import { afterEach, expect, it, vi } from 'vitest';
import { exporter, harness, hash, origin, pack, payload, validator } from './harness';

afterEach(() => vi.unstubAllGlobals());

function rehearsal() {
  const h = harness();
  const start = Math.floor(Date.now() / 1000) - 60;
  Object.assign(h.env, {
    PUBLIC_MOD_PORTAL_ENABLED: 'false', MOD_ADMINS: '12,27', MOD_REHEARSAL_START: String(start),
  });
  return { ...h, start };
}

type Trial = ReturnType<typeof rehearsal>;

async function github(h: Trial, id: number, login = 'maintainer') {
  const begin = await h.request('rehearsal/start');
  expect(begin.status).toBe(303);
  const oauth = new URL(begin.headers.get('location')!);
  expect(oauth.origin).toBe('https://github.com');
  expect(oauth.searchParams.get('redirect_uri')).toBe(origin + '/api/mods/callback');
  expect(oauth.searchParams.get('scope')).toBe('');
  const cookie = begin.headers.get('set-cookie')!.split(';')[0];
  const exchange = vi.fn().mockResolvedValueOnce(Response.json({ access_token: 'test' }))
    .mockResolvedValueOnce(Response.json({ id, login }));
  vi.stubGlobal('fetch', exchange);
  const callback = await h.request('callback?code=test&state=' + oauth.searchParams.get('state'),
    undefined, undefined, { cookie });
  expect(exchange).toHaveBeenCalledTimes(2);
  return callback;
}

async function signIn(h: Trial) {
  const ok = await github(h, 12);
  expect(ok.headers.get('location')).toBe(origin + '/api/mods/rehearsal/');
  const session = ok.headers.getSetCookie().find(c => c.startsWith('__Host-mod-session='))!;
  expect(session).toContain('Secure; HttpOnly; SameSite=Lax');
  expect(Number(session.match(/Max-Age=(\d+)/)![1])).toBeLessThanOrEqual(3540);
  return { cookie: session.split(';')[0], origin, 'x-mod-portal': '1' };
}

it('fails closed for missing, malformed, conflicting, future or expired windows, including service calls', async () => {
  const { env, request, start } = rehearsal();
  const good = env.MOD_REHEARSAL_START;
  for (const bad of [undefined, '', ' ', '0', 'bad', String(start) + 's', String(start + 500), String(start - 3600)]) {
    env.MOD_REHEARSAL_START = bad;
    expect((await request('rehearsal/start')).status).toBe(404);
    expect((await request('checks', validator, {})).status).toBe(404);
    expect((await request('export', exporter)).status).toBe(404);
  }
  env.MOD_REHEARSAL_START = good;
  env.PUBLIC_MOD_PORTAL_ENABLED = 'true';
  expect((await request('dashboard')).status).toBe(404);
  expect((await request('login')).status).toBe(404);
  env.PUBLIC_MOD_PORTAL_ENABLED = 'false';
  env.MOD_ADMINS = undefined;
  expect((await request('rehearsal/start')).status).toBe(404);
  expect((await request('checks', validator, {})).status).toBe(404);
});

it('keeps ordinary entry points and data offline, even for a public admin session or a reviewer with a matching login', async () => {
  const h = rehearsal();
  const { db, request, objects } = h;
  const assets = vi.fn();
  h.env.ASSETS = { fetch: assets };
  for (const actor of [undefined, 1, 12, 13]) {
    for (const path of ['dashboard', 'login', 'callback', 'rehearsal/', 'rehearsal/index.html', 'files/' + '0'.repeat(36) + '/0']) {
      const res = await request(path, actor);
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toContain('no-store');
      expect(await res.json()).toEqual({ error: 'The submission portal is offline.' });
    }
    expect((await request('omissions', actor, {})).status).toBe(404);
    expect((await request('submissions', actor, payload())).status).toBe(404);
    expect((await request('files/' + '0'.repeat(36) + '/0', actor, pack())).status).toBe(404);
  }
  const before = db.prepare('SELECT COUNT(*) AS n FROM sessions').get();
  const denied = await github(h, 13);
  expect(denied.headers.get('location')).toBe(origin + '/mods/submit/?auth=failed');
  expect(denied.headers.get('set-cookie')).not.toContain('__Host-mod-session=');
  expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual(before);
  expect(assets).not.toHaveBeenCalled();
  expect(db.prepare('SELECT * FROM submissions').all()).toEqual([]);
  expect(objects.size).toBe(0);
});

it('isolates the shell and rechecks admin membership, window identity and logout on each request', async () => {
  const h = rehearsal();
  const headers = await signIn(h);
  const asset = vi.fn(async () => new Response('<h1>Desk</h1>', {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=86400' },
  }));
  h.env.ASSETS = { fetch: asset };
  const desk = await h.request('rehearsal/?anything=ignored', undefined, undefined, headers);
  expect(await desk.text()).toBe('<h1>Desk</h1>');
  expect(desk.headers.get('cache-control')).toBe('private, no-store');
  expect(desk.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(desk.headers.get('x-robots-tag')).toContain('noindex');
  expect(asset).toHaveBeenCalledWith(origin + '/api/mods/rehearsal/');
  const dashboard = () => h.request('dashboard', undefined, undefined, headers);
  expect((await (await dashboard()).json()).user.admin).toBe(true);
  h.env.MOD_ADMINS = '27';
  expect((await dashboard()).status).toBe(404);
  expect((await h.request('rehearsal/', undefined, undefined, headers)).status).toBe(404);
  expect(asset).toHaveBeenCalledTimes(1);
  h.env.MOD_ADMINS = '12';
  h.env.MOD_REHEARSAL_START = String(h.start - 3600);
  expect((await dashboard()).status).toBe(404);
  expect((await h.request('export', exporter)).status).toBe(404);
  expect((await h.request('checks', validator, {})).status).toBe(404);
  h.env.MOD_REHEARSAL_START = String(h.start - 1);
  expect((await dashboard()).status).toBe(404);
  delete h.env.MOD_REHEARSAL_START;
  h.env.PUBLIC_MOD_PORTAL_ENABLED = 'true';
  expect((await (await dashboard()).json()).user).toBeUndefined();
  h.env.PUBLIC_MOD_PORTAL_ENABLED = 'false';
  h.env.MOD_REHEARSAL_START = String(h.start);
  expect((await h.request('logout', undefined, {}, headers)).status).toBe(200);
  expect((await dashboard()).status).toBe(404);
});

it('rehearses upload through withdrawal with the same operator roles, origin checks and storage cleanup', async () => {
  const h = rehearsal();
  const headers = await signIn(h);
  const browser = (path: string, data: object) => h.request(path, undefined, data, headers);
  const bytes = pack();
  const sha256 = hash(bytes);
  expect((await h.request('submissions', undefined, payload(), { ...headers, origin: 'https://other.invalid' })).status).toBe(403);
  const { ref } = await (await browser('submissions', payload())).json();
  expect((await browser('files/' + ref + '/0', bytes)).status).toBe(200);
  expect((await h.request('checks', exporter, {})).status).toBe(403);
  expect((await h.request('export', validator)).status).toBe(403);
  expect((await (await h.request('checks', validator, {})).json()).refs).toEqual([ref]);
  expect((await h.request('checks/' + ref, validator, { sha256, passed: true })).status).toBe(200);
  expect((await browser('decide/' + ref, { decision: 'approved', sha256, tested: true })).status).toBe(200);
  expect(await (await h.request('export', exporter)).json()).toEqual({ refs: [ref], withdrawn: [] });
  expect((await browser('withdraw/' + ref, { sha256, reason: 'End of test' })).status).toBe(200);
  expect(await (await h.request('export', exporter)).json()).toEqual({ refs: [], withdrawn: [sha256] });
  expect((await h.request('checks', validator, {})).status).toBe(200);
  expect(h.objects.size).toBe(0);
});
