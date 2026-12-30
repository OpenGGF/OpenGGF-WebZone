import { expect, it } from 'vitest';
import { maxPack, maxShot } from '../../src/lib/mod-submission';
import { exporter, harness, hash, pack, payload, shot, validator } from './harness';

it('accepts only data pack listings within SDK limits and charges for attempts before any upload', async () => {
  const { request, objects, db } = harness();
  const draft = payload();
  for (const change of [
    { rights: false }, { mod: '../x' }, { mod: 'openggf' }, { version: '1.01.0' }, { version: '2147483648.0.1' },
    { kind: 'JAVA' }, { baseGame: 'constructor' }, { provenance: ' ' }, { notes: '\0' },
    { files: [{ sha256: hash(pack()), size: maxPack + 1 }] },
    { files: [...draft.files, { sha256: hash(shot), size: maxShot + 1 }] },
    payload([pack(), shot, shot]), payload([pack(), shot, shot, shot, shot]),
  ]) expect((await request('submissions', 1, { ...draft, ...change })).status).toBe(400);
  expect((await request('submissions', 1, { notes: 'a'.repeat(25000) })).status).toBe(413);
  expect((await request('submissions', 1, draft)).status).toBe(201);
  expect((await request('submissions', 1, draft)).status).toBe(429);
  expect((await request('submissions', 1, { ...draft, mod: 'second' })).status).toBe(201);
  expect((await request('submissions', 1, { ...draft, mod: 'third' })).status).toBe(429);
  db.exec('UPDATE submissions SET bytes=4294967296');
  expect((await request('submissions', 2, draft)).status).toBe(429);
  expect(objects.size).toBe(0);
});

it('locks the file order and digests and exposes only an anonymous queue until validation', async () => {
  const { request, objects } = harness();
  const data = payload([pack(), shot]);
  const { ref } = await (await request('submissions', 1, { ...data, featured: true, account: '2' })).json();
  const file = 'files/' + ref + '/';
  expect((await request(file + 0, 2, pack())).status).toBe(409);
  expect((await request(file + 0, 1, pack(), { 'content-length': '12345678' })).status).toBe(400);
  expect((await request(file + 1, 1, shot)).status).toBe(409);
  const puts = await Promise.all([request(file + 0, 1, pack()), request(file + 0, 1, pack())]);
  expect(puts.map(r => r.status).sort()).toEqual([200, 409]);
  expect((await (await request('checks', validator, {})).json()).refs).toEqual([]);
  expect((await (await request(file + 1, 1, shot)).json()).state).toBe('checking');
  expect(objects.size).toBe(2);
  expect(await (await request('dashboard')).json()).toEqual({
    queue: [{ ref, state: 'checking', created: expect.any(Number), kind: 'MUSIC' }],
  });
  expect((await (await request('dashboard', 2)).json()).mine).toEqual([]);
  const admin = await (await request('dashboard', 12)).json();
  expect(admin.reviews).toEqual([]);
  expect(admin.usage).toMatchObject({ open: 1, checking: 1, approved: 0, bytes: pack().length + shot.length });
  expect((await request(file + 0)).status).toBe(401);
  expect((await request(file + 0, 2)).status).toBe(403);
  expect((await request(file + 0, 12)).status).toBe(404);
  expect((await request(file + 0, exporter)).status).toBe(404);
  const download = await request(file + 1, validator);
  expect(download.headers.get('content-disposition')).toContain('attachment');
  expect(download.headers.get('x-content-type-options')).toBe('nosniff');
  expect(Buffer.from(await download.arrayBuffer())).toEqual(shot);
  const sha256 = hash(pack());
  const approval = { sha256, decision: 'approved', tested: true };
  expect((await request('decide/' + ref, 12, approval)).status).toBe(409);
  expect((await request('decide/' + ref, validator, approval)).status).toBe(403);
  expect((await request('checks/' + ref, exporter, { sha256, passed: true })).status).toBe(403);
  expect((await request('checks/' + ref, validator, { sha256: hash(shot), passed: true })).status).toBe(409);
  expect((await request('checks/' + ref, validator, { sha256, passed: false })).status).toBe(200);
  expect((await request('checks/' + ref, validator, { sha256, passed: true })).status).toBe(409);
  expect((await (await request('dashboard', 1)).json()).mine[0].state).toBe('invalid');
  await request('checks', validator, {});
  expect(objects.size).toBe(0);
});

it('blocks corrupted bytes, oversized PNG headers, stale slots and repeated cancellations', async () => {
  const { request, db, objects } = harness();
  const { ref } = await (await request('submissions', 1, payload())).json();
  expect((await request('files/' + ref + '/0', 1, pack(1))).status).toBe(400);
  expect((await request('files/' + ref + '/0', 1, pack())).status).toBe(409);
  const tooWide = Buffer.from(shot);
  tooWide.writeUInt32BE(641, 16);
  const wide = await (await request('submissions', 1, payload([pack(), tooWide]))).json();
  await request('files/' + wide.ref + '/0', 1, pack());
  expect((await request('files/' + wide.ref + '/1', 1, tooWide)).status).toBe(400);
  const stale = await (await request('submissions', 1, payload())).json();
  db.exec('UPDATE submissions SET created=unixepoch()-3700');
  expect((await request('files/' + stale.ref + '/0', 1, pack())).status).toBe(409);
  await request('checks', validator, {});
  expect(objects.size).toBe(0);
  expect((await (await request('dashboard', 1)).json()).mine[0].state).toBe('expired');
  for (let i = 0; i < 2; i++) {
    const pending = await (await request('submissions', 1, payload())).json();
    expect((await request('cancel/' + pending.ref, 2, {})).status).toBe(409);
    expect((await request('cancel/' + pending.ref, 1, {})).status).toBe(200);
  }
  // Five tries so far, and only the one that expired counts. Twelve is the end of it.
  for (let i = 5; i < 12; i++) {
    const pending = await (await request('submissions', 1, payload())).json();
    expect((await request('cancel/' + pending.ref, 1, {})).status).toBe(200);
  }
  expect((await request('submissions', 1, payload())).status).toBe(429);
});

it.each(['cancel', 'expire'])('retries a late upload after %s and a failed delete', async action => {
  const { request, env, db, objects } = harness();
  const { ref } = await (await request('submissions', 1, payload())).json();
  const sweep = () => request('checks', validator, {});
  const cleared = () => db.prepare('SELECT cleared FROM submissions WHERE ref=?').get(ref)?.cleared;
  const put = env.MOD_FILES.put.bind(env.MOD_FILES);
  const remove = env.MOD_FILES.delete;
  let duringUpload;
  env.MOD_FILES.put = async (...args: Parameters<typeof put>) => {
    if (action === 'cancel') await request('cancel/' + ref, 1, {});
    else db.exec('UPDATE submissions SET created=unixepoch()-3700');
    await sweep();
    duringUpload = cleared();
    env.MOD_FILES.delete = async () => { throw new Error('Storage unavailable'); };
    return put(...args);
  };
  const result = await request('files/' + ref + '/0', 1, pack());
  // Expiry can reclaim an abandoned upload. A late completion must re-open cleanup.
  expect(duringUpload).toBe(action === 'cancel' ? 0 : 1);
  expect(result.status).toBe(409);
  expect((await sweep()).status).toBe(503);
  expect(cleared()).toBe(0);
  expect(objects.size).toBe(1);
  env.MOD_FILES.delete = remove;
  expect((await sweep()).status).toBe(200);
  expect(objects.size).toBe(0);
  expect(cleared()).toBe(1);
});

it('requires a different moderator, allows resubmission and keeps feedback private', async () => {
  const { request, submit } = harness();
  const { ref, approve } = await submit(12);
  const action = 'decide/' + ref;
  expect((await request(action, 12, approve)).status).toBe(409);
  expect((await request(action, 1, approve)).status).toBe(403);
  expect((await request(action, 13, { ...approve, tested: false })).status).toBe(400);
  expect((await request(action, 13, { ...approve, decision: 'changes' })).status).toBe(400);
  const feedback = 'Credit the composer';
  expect((await request(action, 13, { ...approve, decision: 'changes', feedback })).status).toBe(200);
  expect((await request(action, 13, approve)).status).toBe(409);
  expect((await (await request('dashboard', 12)).json()).mine[0].feedback).toBe(feedback);
  expect(await (await request('dashboard', 2)).text()).not.toContain(feedback);
  const next = await submit(12, 1);
  expect((await request('decide/' + next.ref, 13, next.approve)).status).toBe(200);
});

it('settles competing claims at approval, preserves identity and version, and never resurrects old releases', async () => {
  const { request, submit, db, objects } = harness();
  const first = await submit(1, 1, { version: '1.9.0' });
  const other = await submit(2, 2, { version: '1.10.0' });
  const act = await request('decide/' + first.ref, 12, { ...first.approve, featured: true });
  expect(act.status).toBe(200);
  expect((await request('decide/' + other.ref, 13, other.approve)).status).toBe(409);
  expect((await request('cancel/' + first.ref, 1, {})).status).toBe(409);
  expect((await request('decide/' + other.ref, 12,
    { ...other.approve, decision: 'rejected', feedback: 'ID in use' })).status).toBe(200);
  const draft = { ...payload([pack(3)]), version: '1.10.0' };
  for (const change of [{ kind: 'RESKIN' }, { baseGame: 's1' }, { version: '1.9.0' }, { version: '1.8.9' }])
    expect((await request('submissions', 1, { ...draft, ...change })).status).toBe(409);
  db.exec("UPDATE sessions SET login='changed' WHERE account='1'");
  const next = await submit(1, 3, { version: '1.10.0' });
  expect((await request('decide/' + next.ref, 12, next.approve)).status).toBe(200);
  const snapshot = async () => (await request('export', exporter)).json();
  expect(await snapshot()).toEqual({ refs: [next.ref], withdrawn: [] });
  expect((await request('files/' + first.ref + '/0', exporter)).status).toBe(404);
  expect((await request('files/' + next.ref + '/0', validator)).status).toBe(404);
  expect((await request('files/' + next.ref + '/0', exporter)).status).toBe(200);
  expect((await (await request('candidates/' + next.ref, exporter)).json()).featured).toBe(0);
  const report = { sha256: next.sha256, reason: 'Issue with a track' };
  expect((await request('reports', 2, report)).status).toBe(201);
  expect((await request('reports', 2, report)).status).toBe(409);
  expect((await (await request('dashboard', 13)).json()).reports[0].reason).toBe(report.reason);
  expect((await request('withdraw/' + next.ref, 1, report)).status).toBe(403);
  expect((await request('withdraw/' + next.ref, 13, report)).status).toBe(200);
  expect((await (await request('dashboard', 12)).json()).reports).toEqual([]);
  expect(await snapshot()).toEqual({ refs: [], withdrawn: [next.sha256] });
  expect((await request('submissions', 2, { ...draft, version: '2.0.0', files: payload([pack(4)]).files })).status).toBe(409);
  expect((await request('submissions', 1, { ...draft, version: '2.0.0' })).status).toBe(409);
  await request('checks', validator, {});
  expect(objects.size).toBe(0);
  expect(await snapshot()).toEqual({ refs: [], withdrawn: [next.sha256] });
});
