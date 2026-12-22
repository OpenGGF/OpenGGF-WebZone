import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { harness, origin, validator } from './harness';

afterEach(() => vi.unstubAllGlobals());

it('keeps a disabled or misbound portal and cross-origin write attempts closed', async () => {
  const { request, env } = harness();
  expect((await request('submissions', 1, {}, { origin: 'https://untrusted.invalid' })).status).toBe(403);
  expect((await request('logout', 1, {}, { 'x-mod-portal': '' })).status).toBe(403);
  expect((await request('checks', validator, {}, { origin })).status).toBe(403);
  expect((await request('export', 'invalid')).status).toBe(401);
  env.PUBLIC_MOD_PORTAL_ENABLED = 'false';
  expect((await request('login')).status).toBe(404);
  env.PUBLIC_MOD_PORTAL_ENABLED = 'true';
  env.MOD_PORTAL_ORIGIN = 'https://another.invalid';
  expect((await request('login')).status).toBe(404);
  env.MOD_PORTAL_ORIGIN = origin;
  env.MOD_EXPORT_TOKEN = validator;
  expect((await request('dashboard')).status).toBe(404);
});

it('binds a short-lived login to GitHub state and PKCE, stores only a session hash and invalidates logout', async () => {
  const { request, db } = harness();
  const report = 'a'.repeat(64);
  const start = await request('login?report=' + report);
  const url = new URL(start.headers.get('location')!);
  expect(url.origin).toBe('https://github.com');
  expect(url.searchParams.get('scope')).toBe('');
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  const cookie = start.headers.get('set-cookie')!.split(';')[0];
  const state = url.searchParams.get('state');
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ access_token: 'test-token' }))
    .mockResolvedValueOnce(Response.json({ id: 12, login: 'new-handle' }));
  vi.stubGlobal('fetch', fetch);
  const bad = await request('callback?code=test&state=bad', undefined, undefined, { cookie });
  expect(bad.headers.get('location')).toContain('?auth=failed');
  expect(fetch).not.toHaveBeenCalled();
  const response = await request('callback?code=test&state=' + state, undefined, undefined, { cookie });
  expect(response.headers.get('location')).toBe(origin + '/mods/submit/?report=' + report);
  const verifier = fetch.mock.calls[0][1].body.get('code_verifier');
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(url.searchParams.get('code_challenge'));
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer test-token');
  expect(response.headers.get('cache-control')).toContain('no-store');
  const session = response.headers.getSetCookie().find(s => s.startsWith('__Host-mod-session='))!;
  expect(session).toContain('Secure; HttpOnly; SameSite=Lax');
  const headers = { cookie: session.split(';')[0] };
  const saved = JSON.stringify(db.prepare('SELECT * FROM sessions').all());
  expect(saved).not.toContain(headers.cookie.split('=')[1]);
  expect(saved).not.toContain('test-token');
  expect((await (await request('dashboard', undefined, undefined, headers)).json()).user)
    .toEqual({ login: 'new-handle', moderator: true, admin: false });
  expect((await request('logout', 1, {}, headers)).status).toBe(200);
  expect((await (await request('dashboard', undefined, undefined, headers)).json()).user).toBeUndefined();
});

it('does not follow a token exchange redirect or authorise an expired session', async () => {
  const { request, db } = harness();
  const start = await request('login');
  const cookie = start.headers.get('set-cookie')!.split(';')[0];
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  const fetch = vi.fn().mockResolvedValue(Response.redirect('https://example.invalid/'));
  vi.stubGlobal('fetch', fetch);
  const response = await request('callback?code=test&state=' + state, undefined, undefined, { cookie });
  expect(response.headers.get('location')).toContain('auth=failed');
  expect(fetch.mock.calls[0][1].redirect).toBe('manual');
  expect(fetch).toHaveBeenCalledTimes(1);
  db.exec('UPDATE sessions SET expires=0');
  expect((await request('submissions', 12, {})).status).toBe(401);
});
