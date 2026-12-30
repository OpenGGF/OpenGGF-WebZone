import { digestPattern } from '../src/lib/mod-submission';
import { json, PortalError, requireThat, type Env } from './http';

export interface Account { id: string; login: string; moderator: boolean; admin: boolean }
const oauth = '__Host-mod-oauth';
const session = '__Host-mod-session';
const lifetime = 12 * 3600;

function cookie(name: string, value: string, seconds: number) {
  return name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds;
}

function read(request: Request, name: string) {
  return request.headers.get('cookie')?.split(';').map(c => c.trim())
    .find(c => c.startsWith(name + '='))?.slice(name.length + 1) ?? '';
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function nonce() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}

async function hash(value: string) {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
}

const accountList = /^[1-9]\d*(,[1-9]\d*)*$/;

// The operator sets a fixed start, never a sliding expiry. Old deployments and
// malformed or conflicting settings must stay closed, even for service tokens.
function remaining(env: Env) {
  return Number(env.MOD_REHEARSAL_START) + 3600 - Math.floor(Date.now() / 1000);
}

export function portalMode(url: URL, env: Env): 'public' | 'rehearsal' | undefined {
  const ready = env.MOD_DB && env.MOD_FILES &&
    url.protocol === 'https:' && url.origin === env.MOD_PORTAL_ORIGIN &&
    env.MOD_GITHUB_ID && env.MOD_GITHUB_SECRET && (env.MOD_REVIEWERS || env.MOD_ADMINS) &&
    (!env.MOD_REVIEWERS || accountList.test(env.MOD_REVIEWERS)) &&
    (!env.MOD_ADMINS || accountList.test(env.MOD_ADMINS)) &&
    env.MOD_VALIDATOR_TOKEN?.length >= 32 && env.MOD_EXPORT_TOKEN?.length >= 32 &&
    env.MOD_VALIDATOR_TOKEN !== env.MOD_EXPORT_TOKEN;
  if (!ready) return;
  if (env.MOD_REHEARSAL_START === undefined) {
    return env.PUBLIC_MOD_PORTAL_ENABLED === 'true' ? 'public' : undefined;
  }
  if (env.PUBLIC_MOD_PORTAL_ENABLED !== 'false' || !env.MOD_ADMINS ||
      !/^[1-9]\d{9}$/.test(env.MOD_REHEARSAL_START)) return;
  const seconds = remaining(env);
  if (seconds > 0 && seconds <= 3600) return 'rehearsal';
}

// Bind both OAuth state and stored session hashes to this one window. A
// public login cannot be carried into a rehearsal or reused in reverse.
function oauthCookie(env: Env) {
  return env.MOD_REHEARSAL_START ? oauth + '-' + env.MOD_REHEARSAL_START : oauth;
}

async function sessionHash(env: Env, raw: string) {
  const digest = await hash(raw);
  return env.MOD_REHEARSAL_START ? 'rehearsal:' + env.MOD_REHEARSAL_START + ':' + digest : digest;
}

export async function service(request: Request, env: Env) {
  const auth = request.headers.get('authorization');
  if (!auth) return;
  requireThat(!request.headers.has('origin') && !request.headers.has('cookie'), 403, 'Use the operator client.');
  const token = await hash(auth);
  // A reused desk secret must never authenticate as a more privileged operator.
  const desk = env.MOD_DESK_TOKEN;
  if (desk && token === await hash('Bearer ' + desk)) {
    requireThat(desk.length >= 32 && desk !== env.MOD_VALIDATOR_TOKEN && desk !== env.MOD_EXPORT_TOKEN &&
      desk !== env.MOD_JAVA_EXPORT_TOKEN, 401, 'Invalid credentials.');
    return 'desk';
  }
  // Can only add a repaired copy beside a submission that is already with us.
  const repair = env.MOD_REPAIR_TOKEN;
  if (repair && token === await hash('Bearer ' + repair)) {
    requireThat(repair.length >= 32 && repair !== desk && repair !== env.MOD_VALIDATOR_TOKEN && repair !== env.MOD_EXPORT_TOKEN &&
      repair !== env.MOD_JAVA_EXPORT_TOKEN, 401, 'Invalid credentials.');
    return 'repair';
  }
  if (token === await hash('Bearer ' + env.MOD_VALIDATOR_TOKEN)) return 'validator';
  if (token === await hash('Bearer ' + env.MOD_EXPORT_TOKEN)) return 'export';
  // Optional. Only opens the read-only list of approved Java mods and their source.
  const java = env.MOD_JAVA_EXPORT_TOKEN;
  if (java && java.length >= 32 && token === await hash('Bearer ' + java)) return 'java-export';
  throw new PortalError(401, 'Invalid credentials.');
}

export async function account(request: Request, env: Env): Promise<Account | undefined> {
  const raw = read(request, session);
  if (!raw) return;
  const row = await env.MOD_DB.prepare('SELECT account,login FROM sessions WHERE token_hash=? AND expires>unixepoch()')
    .bind(await sessionHash(env, raw)).first<{ account: string; login: string }>();
  if (!row) return;
  // Resolve roles on every request, including for sessions opened before a role change.
  const admin = Boolean(env.MOD_ADMINS?.split(',').includes(row.account));
  const moderator = admin || Boolean(env.MOD_REVIEWERS?.split(',').includes(row.account));
  return { id: row.account, login: row.login, moderator, admin };
}

export async function logout(request: Request, env: Env) {
  await env.MOD_DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sessionHash(env, read(request, session))).run();
  const response = json({ ok: true });
  response.headers.append('set-cookie', cookie(session, '', 0));
  return response;
}

function redirect(location: string, value: string) {
  return new Response(null, { status: 303, headers: { location, 'set-cookie': value } });
}

export async function login(env: Env, report: string | null) {
  const state = nonce();
  const verifier = nonce();
  const params = new URLSearchParams({
    client_id: env.MOD_GITHUB_ID, redirect_uri: env.MOD_PORTAL_ORIGIN + '/api/mods/callback',
    scope: '', state, code_challenge: await hash(verifier), code_challenge_method: 'S256',
  });
  return redirect('https://github.com/login/oauth/authorize?' + params, cookie(oauthCookie(env),
    state + '.' + verifier + (report && digestPattern.test(report) ? '.' + report : ''), 600));
}

export async function callback(request: Request, env: Env) {
  const params = new URL(request.url).searchParams;
  const [state, verifier, report] = read(request, oauthCookie(env)).split('.');
  if (env.MOD_REHEARSAL_START) requireThat(state, 404, 'The submission portal is offline.');
  const code = params.get('code');
  const clear = cookie(oauthCookie(env), '', 0);
  const portal = env.MOD_PORTAL_ORIGIN + '/mods/submit/';
  const failure = () => redirect(portal + '?auth=failed', clear);
  if (!state || !verifier || !code || params.get('state') !== state) return failure();

  // Only the stable numeric ID grants rights. Use the token once, then discard it.
  const headers = { Accept: 'application/json', 'User-Agent': 'OpenGGF-Mod-Portal' };
  try {
    const grant = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers,
      body: new URLSearchParams({ client_id: env.MOD_GITHUB_ID, client_secret: env.MOD_GITHUB_SECRET,
        code, code_verifier: verifier, redirect_uri: env.MOD_PORTAL_ORIGIN + '/api/mods/callback' }),
    });
    if (!grant.ok) return failure();
    const token = await grant.json() as { access_token?: string };
    if (!token.access_token) return failure();
    const profile = await fetch('https://api.github.com/user', {
      headers: { ...headers, Authorization: 'Bearer ' + token.access_token },
      redirect: 'manual', signal: AbortSignal.timeout(10000),
    });
    if (!profile.ok) return failure();
    const { id, login } = await profile.json() as { id: number; login: string };
    if (!Number.isSafeInteger(id) || id <= 0 || typeof login !== 'string' || !login) return failure();
    const rehearsal = env.MOD_REHEARSAL_START !== undefined;
    const seconds = rehearsal ? remaining(env) : lifetime;
    if (rehearsal && (!env.MOD_ADMINS?.split(',').includes(String(id)) || seconds <= 0)) return failure();
    const raw = nonce();
    const db = env.MOD_DB;
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE expires<=unixepoch() OR token_hash=?')
        .bind(await sessionHash(env, read(request, session))),
      db.prepare('INSERT INTO sessions VALUES (?,?,?,unixepoch()+?)').bind(await sessionHash(env, raw), String(id), login, seconds),
    ]);
    const destination = rehearsal ? env.MOD_PORTAL_ORIGIN + '/api/mods/rehearsal/' :
      portal + (report && digestPattern.test(report) ? '?report=' + report : '');
    const response = redirect(destination, clear);
    response.headers.append('set-cookie', cookie(session, raw, seconds));
    return response;
  } catch {
    return failure();
  }
}
