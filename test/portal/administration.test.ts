import { expect, it } from 'vitest';
import { exporter, harness, hash, origin, pack, payload, validator } from './harness';

const anonymous = { origin, 'x-mod-portal': '1' };

it('grants self-review only to configured account IDs and rechecks the role on every request', async () => {
  const { request, submit, env, db } = harness();
  const { ref, approve, sha256 } = await submit(12);
  const action = 'decide/' + ref;
  const dashboard = async () => (await request('dashboard', 12)).json();
  expect((await dashboard()).reviews).toEqual([]);
  expect((await request(action, 12, { ...approve, admin: true })).status).toBe(409);
  env.MOD_ADMINS = '12, 13';
  expect((await request('dashboard', 12)).status).toBe(404);
  delete env.MOD_REVIEWERS;
  delete env.MOD_ADMINS;
  expect((await request('dashboard', 12)).status).toBe(404);
  env.MOD_ADMINS = '12';
  db.exec("UPDATE sessions SET login='renamed' WHERE account IN ('12','1')");
  expect((await dashboard()).user).toEqual({ login: 'renamed', moderator: true, admin: true });
  expect((await dashboard()).reviews).toMatchObject([{ ref, own: 1 }]);
  expect((await request(action, 1, approve)).status).toBe(403);
  expect((await request(action, 12, { ...approve, tested: false })).status).toBe(400);
  expect((await request(action, 12, { ...approve, sha256: hash(pack(2)) })).status).toBe(409);
  expect((await request(action, 12, approve)).status).toBe(200);
  expect(db.prepare('SELECT account,reviewer FROM submissions WHERE ref=?').get(ref))
    .toEqual({ account: '12', reviewer: '12' });

  const report = { sha256, reason: 'Check the credits' };
  const filed = await (await request('reports', 2, report)).json();
  const dismiss = 'dismiss/' + filed.ref;
  expect((await dashboard()).reports).toMatchObject([filed]);
  env.MOD_REVIEWERS = '12,13';
  delete env.MOD_ADMINS;
  expect((await dashboard()).reports).toEqual([]);
  expect((await request(dismiss, 12, {})).status).toBe(409);
  expect((await request('withdraw/' + ref, 12, report)).status).toBe(409);
  env.MOD_ADMINS = '12';
  expect((await request(dismiss, 12, {})).status).toBe(200);
  expect(db.prepare('SELECT closed_by FROM reports').get()).toEqual({ closed_by: '12' });
});

it('still requires the SDK to accept the exact admin upload before a decision', async () => {
  const { request, env } = harness();
  env.MOD_ADMINS = '1';
  const { ref } = await (await request('submissions', 1, payload())).json();
  await request('files/' + ref + '/0', 1, pack());
  const decision = { sha256: hash(pack()), decision: 'approved', tested: true };
  expect((await request('decide/' + ref, 1, decision)).status).toBe(409);
  expect((await request('checks/' + ref, 1, { ...decision, passed: true })).ok).toBe(false);
  expect((await request('checks/' + ref, validator, { ...decision, passed: false })).status).toBe(200);
  expect((await request('decide/' + ref, 1, decision)).status).toBe(409);
});

it('hides across updates, guards every export route and audits reversible admin actions', async () => {
  const { request, submit, env, db, objects } = harness();
  env.MOD_ADMINS = '12,13';
  const first = await submit(1);
  const dashboard = async (actor: number) => (await request('dashboard', actor)).json();
  const snapshot = async () => (await request('export', exporter)).json();
  const change = (ref: string, actor: number | string, data: object) => request('visibility/' + ref, actor, data);
  const hide = { sha256: first.sha256, hidden: true, reason: 'Private reason', visibilityId: 0 };
  expect((await change(first.ref, 12, hide)).status).toBe(409);
  expect((await request('decide/' + first.ref, 12, first.approve)).status).toBe(200);
  expect((await dashboard(12)).releases).toMatchObject([{ ref: first.ref, hidden: 0, visibilityId: 0 }]);
  env.MOD_ADMINS = '12';
  for (const actor of [1, 13, exporter, validator])
    expect((await change(first.ref, actor, { ...hide, admin: true })).status).toBe(403);
  expect((await change(first.ref, 12, { ...hide, reason: ' ' })).status).toBe(400);
  expect((await change(first.ref, 12, { ...hide, sha256: hash(pack(1)) })).status).toBe(409);
  expect((await change(first.ref, 12, hide)).status).toBe(200);
  expect((await change(first.ref, 12, hide)).status).toBe(409);
  expect(await snapshot()).toEqual({ refs: [], withdrawn: [] });
  expect((await request('files/' + first.ref + '/0', exporter)).status).toBe(404);
  expect((await request('candidates/' + first.ref, exporter)).status).toBe(404);
  await request('checks', validator, {});
  expect(objects.size).toBe(1);
  expect((await dashboard(1)).mine[0].hidden).toBe(1);
  for (const actor of [undefined, 1, 13]) {
    const data = await (await request('dashboard', actor)).json();
    expect(data.releases).toBeUndefined();
    expect(JSON.stringify(data)).not.toContain(hide.reason);
  }
  expect((await dashboard(12)).usage).toMatchObject({ approved: 1, activeBytes: pack().length });
  const next = await submit(1, 1, { version: '2.0.0' });
  expect((await request('decide/' + next.ref, 13, next.approve)).status).toBe(200);
  expect(await snapshot()).toEqual({ refs: [], withdrawn: [] });
  const current = (await dashboard(12)).releases[0];
  expect(current).toMatchObject({ ref: next.ref, hidden: 1, changedBy: '12', reason: hide.reason });
  const digests = [first.sha256, next.sha256, hash(pack(3))];
  const omissions = async () => (await request('omissions', undefined, { digests }, anonymous)).json();
  expect((await omissions()).omitted.sort()).toEqual(digests.slice(0, 2).sort());
  const restore = { ...hide, hidden: false, visibilityId: current.visibilityId, reason: 'Checked' };
  expect((await change(first.ref, 12, restore)).status).toBe(409);
  env.MOD_ADMINS = '12,13';
  expect((await change(next.ref, 13, { ...restore, sha256: next.sha256 })).status).toBe(200);
  expect((await change(next.ref, 12, { ...hide, sha256: next.sha256 })).status).toBe(409);
  expect(await snapshot()).toEqual({ refs: [next.ref], withdrawn: [] });
  expect((await request('files/' + next.ref + '/0', exporter)).status).toBe(200);
  expect(await omissions()).toEqual({ omitted: [] });
  expect(db.prepare('SELECT hidden,changed_by FROM mod_visibility ORDER BY id').all())
    .toEqual([{ hidden: 1, changed_by: '12' }, { hidden: 0, changed_by: '13' }]);
});

it('keeps a superseded listing manageable when its replacement is withdrawn, without exporting it again', async () => {
  const { request, submit, env } = harness();
  env.MOD_ADMINS = '12';
  const first = await submit(1);
  await request('decide/' + first.ref, 12, first.approve);
  const update = await submit(1, 1, { version: '2.0.0' });
  await request('decide/' + update.ref, 12, update.approve);
  const releases = async () => (await (await request('dashboard', 12)).json()).releases;
  const omitted = async () => (await (await request('omissions', undefined,
    { digests: [first.sha256] }, anonymous)).json()).omitted;
  const hide = { sha256: first.sha256, hidden: true, reason: 'Check older listing', visibilityId: 0 };
  expect(await releases()).toMatchObject([{ ref: update.ref }]);
  expect((await request('visibility/' + first.ref, 12, hide)).status).toBe(409);
  expect((await request('withdraw/' + update.ref, 12, { sha256: update.sha256, reason: 'Recalled' })).status).toBe(200);
  await request('checks', validator, {});
  expect(await releases()).toMatchObject([{ ref: first.ref, state: 'superseded', hidden: 0 }]);
  expect((await request('visibility/' + first.ref, 12, hide)).status).toBe(200);
  expect(await omitted()).toEqual([first.sha256]);
  const [entry] = await releases();
  expect((await request('visibility/' + first.ref, 12,
    { ...hide, hidden: false, visibilityId: entry.visibilityId })).status).toBe(200);
  expect(await omitted()).toEqual([]);
  expect(await (await request('export', exporter)).json()).toEqual({ refs: [], withdrawn: [update.sha256] });
  expect((await request('files/' + first.ref + '/0', exporter)).status).toBe(404);
  await request('withdraw/' + first.ref, 12, { sha256: first.sha256, reason: 'Also recalled' });
  expect(await releases()).toEqual([]);
});

it('allows admins to permanently disable their hidden pack without losing the withdrawal', async () => {
  const { request, submit, env, db, objects } = harness();
  env.MOD_ADMINS = '12';
  const { ref, approve, sha256 } = await submit(12);
  await request('decide/' + ref, 12, approve);
  const data = { sha256, reason: 'Recalled', hidden: true, visibilityId: 0 };
  expect((await request('visibility/' + ref, 12, data)).status).toBe(200);
  expect((await request('withdraw/' + ref, 12, data)).status).toBe(200);
  expect((await request('visibility/' + ref, 12, { ...data, hidden: false, visibilityId: 1 })).status).toBe(409);
  expect(db.prepare('SELECT withdrawn_by FROM submissions').get()).toEqual({ withdrawn_by: '12' });
  await request('checks', validator, {});
  expect(objects.size).toBe(0);
  expect(await (await request('export', exporter)).json()).toEqual({ refs: [], withdrawn: [sha256] });
  const check = (digests: string[]) => request('omissions', undefined, { digests }, anonymous);
  expect(await (await check([sha256])).json()).toEqual({ omitted: [sha256] });
  expect(await (await check([hash(pack(3))])).json()).toEqual({ omitted: [] });
  expect((await check(['invalid'])).status).toBe(400);
  expect((await check(Array(512).fill(sha256))).status).toBe(200);
  expect((await check(Array(513).fill(sha256))).status).toBe(400);
  expect((await request('omissions', undefined, { digests: [sha256] })).status).toBe(403);
});
