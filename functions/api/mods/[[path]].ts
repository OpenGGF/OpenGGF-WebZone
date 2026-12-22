import { account, callback, login, logout, portalMode, service } from '../../../portal/auth';
import { json, PortalError, requireThat, secure, type Env } from '../../../portal/http';
import { cancel, download, reserve, upload } from '../../../portal/submissions';
import { candidate, checked, checks, dashboard, decide, dismiss, findRelease, omissions, report, snapshot, visibility, withdraw }
  from '../../../portal/review';

async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  const mode = portalMode(url, env);
  const offline = 'The submission portal is offline.';
  requireThat(mode, 404, offline);
  const action = request.method + ' ' + url.pathname.slice('/api/mods/'.length);
  const files = action.match(/^(GET|PUT) files\/([a-f0-9-]{36})\/([0-3])$/);
  const worker = await service(request, env);
  if (worker) {
    const state = worker === 'validator' ? 'checking' : 'approved';
    if (worker === 'validator' && action === 'POST checks') return checks(env);
    if (worker === 'export' && action === 'GET export') return snapshot(env);
    const job = action.match(/^GET candidates\/([a-f0-9-]{36})$/);
    if (job) return candidate(env, job[1], state);
    if (files && files[1] === 'GET') return download(env, files[2], Number(files[3]), state);
    const result = action.match(/^POST checks\/([a-f0-9-]{36})$/);
    if (worker === 'validator' && result) return checked(request, env, result[1]);
    throw new PortalError(403, 'Access denied.');
  }
  if (mode === 'public' && action === 'GET login') return login(env, url.searchParams.get('report'));
  if (mode === 'rehearsal' && action === 'GET rehearsal/start') return login(env, null);
  if (action === 'GET callback') return callback(request, env);
  // Authorise before every browser route, including the normally anonymous
  // dashboard and omissions lookup. Never send cookies to the asset binding.
  const admin = mode === 'rehearsal' ? await account(request, env) : undefined;
  if (mode === 'rehearsal') {
    requireThat(admin?.admin, 404, offline);
    if (action === 'GET rehearsal/') {
      const shell = await env.ASSETS?.fetch(url.origin + '/api/mods/rehearsal/');
      requireThat(shell?.status === 200 && shell.headers.get('content-type')?.startsWith('text/html'), 404, offline);
      return new Response(shell.body, { headers: {
        'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex, nofollow',
      } });
    }
  }
  if (request.method !== 'GET') {
    requireThat(request.headers.get('origin') === url.origin && request.headers.get('x-mod-portal') === '1',
      403, 'Use the submission portal.');
  }
  if (action === 'POST omissions') return omissions(request, env);
  const user = admin ?? await account(request, env);
  if (action === 'GET dashboard') return dashboard(env, user);
  requireThat(user, 401, 'Sign in again to continue.');
  if (action === 'POST logout') return logout(request, env);
  if (action === 'POST submissions') return reserve(request, env, user);
  if (action === 'POST reports') return report(request, env, user);
  const cancellation = action.match(/^POST cancel\/([a-f0-9-]{36})$/);
  if (cancellation) return cancel(env, user, cancellation[1]);
  if (files && files[1] === 'PUT') return upload(request, env, user, files[2], Number(files[3]));
  requireThat(user.moderator, 403, 'Moderator access required.');
  if (files) return download(env, files[2], Number(files[3]), 'review');
  const decision = action.match(/^POST (decide|dismiss|visibility|withdraw)\/([a-f0-9-]{36})$/);
  if (decision) {
    if (decision[1] === 'decide') return decide(request, env, user, decision[2]);
    if (decision[1] === 'dismiss') return dismiss(env, user, decision[2]);
    if (decision[1] === 'visibility') return visibility(request, env, user, decision[2]);
    return withdraw(request, env, user, decision[2]);
  }
  const release = action.match(/^GET releases\/([a-f0-9]{64})$/);
  if (release) return findRelease(env, release[1]);
  throw new PortalError(404, 'Unknown action.');
}

export async function onRequest({ request, env }: { request: Request; env: Env }) {
  try {
    return secure(await route(request, env));
  } catch (error) {
    if (error instanceof PortalError) return secure(json({ error: error.message }, error.status));
    return secure(json({ error: 'Portal unavailable. Please try again later.' }, 503));
  }
}
