import { expect, it } from 'vitest';
import { exporter, harness, hash, javaExporter, origin, pack as packFile, payload, shot, validator } from './harness';
import { facts, jarFile, javaPayload, sourceZip } from './java-fixtures';

const desk = 'd'.repeat(40);

it('limits the optional desk credential to its own read routes', async () => {
  const { env, request } = harness();
  expect((await request('desk', desk)).status).toBe(401);
  env.MOD_DESK_TOKEN = 'short';
  expect((await request('desk', 'short')).status).toBe(401);
  for (const actor of [validator, exporter, javaExporter]) {
    env.MOD_DESK_TOKEN = actor;
    for (const path of ['desk', 'export', 'java/export']) expect((await request(path, actor)).status).toBe(401);
    expect((await request('checks', actor, {})).status).toBe(401);
  }
  env.MOD_DESK_TOKEN = desk;
  for (const actor of [validator, exporter, javaExporter, 12, undefined])
    expect((await request('desk', actor)).ok).toBe(false);
  for (const headers of [{ origin }, { cookie: '__Host-mod-session=account-12' }])
    expect((await request('desk', desk, undefined, headers)).status).toBe(403);
  const ref = crypto.randomUUID();
  for (const prefix of ['', 'java/']) {
    for (const path of ['dashboard', 'export', 'candidates/' + ref])
      expect((await request(prefix + path, desk)).status).toBe(403);
    for (const path of ['desk', 'checks', 'checks/' + ref, 'submissions', 'cancel/' + ref, 'decide/' + ref,
      'visibility/' + ref, 'dismiss/' + ref, 'withdraw/' + ref])
      expect((await request(prefix + path, desk, {})).status).toBe(403);
    expect((await request(prefix + 'files/' + ref + '/0', desk, shot)).status).toBe(403);
  }
});

it('reads only waiting listings, checker facts and exact files, rechecking state per request', async () => {
  const { env, submit, request } = harness();
  env.MOD_DESK_TOKEN = desk;
  const pack = await submit();
  const files = [jarFile(), sourceZip(), shot];
  const { ref } = await (await request('java/submissions', 2, javaPayload(files))).json();
  for (const [i, bytes] of files.entries()) await request('java/files/' + ref + '/' + i, 2, bytes);
  const queue = async () => (await (await request('desk', desk)).json()).queue;
  expect(await queue()).toEqual([{ ref: pack.ref, kind: 'MUSIC', created: expect.any(Number), state: 'review' }]);
  const listing = 'java/desk/' + ref;
  const asset = 'java/files/' + ref + '/';
  for (const path of [listing, asset + 0]) expect((await request(path, desk)).status).toBe(404);
  await request('java/checks/' + ref, validator, { passed: true, sha256: hash(files[0]), sourceSha256: hash(files[1]), facts });
  env.PUBLIC_MOD_JAVA_ENABLED = 'false';
  expect(await queue()).toHaveLength(2);
  const row = await (await request(listing, desk)).json();
  expect(row).toMatchObject({ ref, kind: 'JAVA', account: '2', login: 'user-2', facts, files: javaPayload(files).files });
  expect(Object.keys(row).sort()).toEqual('account created facts files games kind licence login mod notes packaging provenance ref repository state version'.split(' '));
  for (const [i, bytes] of files.entries()) expect(Buffer.from(await (await request(asset + i, desk)).arrayBuffer())).toEqual(bytes);
  const detail = 'desk/' + pack.ref;
  const jar = 'files/' + pack.ref + '/0';
  expect(await (await request(detail, desk)).json()).toMatchObject({ kind: 'MUSIC', state: 'review', baseGame: 's2' });
  expect(hash(new Uint8Array(await (await request(jar, desk)).arrayBuffer()))).toBe(pack.sha256);
  for (const actor of [validator, exporter, javaExporter])
    for (const path of [detail, jar, listing, asset + 1]) expect((await request(path, actor)).ok).toBe(false);
  await request('java/cancel/' + ref, 2, {});
  await request('decide/' + pack.ref, 12, pack.approve);
  expect(await queue()).toEqual([]);
  for (const path of [detail, jar, listing, asset + 1]) expect((await request(path, desk)).status).toBe(404);
});

it('only gives the desk a brief failure reason and keeps creator feedback after cleanup', async () => {
  const { env, request, db } = harness();
  env.MOD_DESK_TOKEN = desk;
  const pack = packFile();
  const { ref } = await (await request('submissions', 1, payload([pack]))).json();
  await request('files/' + ref + '/0', 1, pack);
  await request('checks/' + ref, validator, { sha256: hash(pack), passed: false, issue: 'images' });
  const files = [jarFile(), sourceZip()];
  const { ref: java } = await (await request('java/submissions', 2, javaPayload(files))).json();
  for (const [i, bytes] of files.entries()) await request('java/files/' + java + '/' + i, 2, bytes);
  await request('java/checks/' + java, validator, { sha256: hash(files[0]), sourceSha256: hash(files[1]),
    passed: false, issue: 'identity' });
  db.prepare('UPDATE submissions SET created=unixepoch()-60 WHERE ref=?').run(ref);
  const failures = async () => (await (await request('desk', desk)).json()).failed;
  const expected = [
    { ref: java, created: expect.any(Number), kind: 'JAVA', mod: 'demo-mod', version: '1.0.0', login: 'user-2', reason: 'identity' },
    { ref, created: expect.any(Number), kind: 'MUSIC', mod: 'sky-music', version: '1.0.0', login: 'user-1', reason: 'images' },
  ];
  expect(await failures()).toEqual(expected);
  expect(await (await request('dashboard')).json()).toEqual({ queue: [] });
  for (const path of ['desk/' + ref, 'files/' + ref + '/0', 'java/desk/' + java, 'java/files/' + java + '/1'])
    expect((await request(path, desk)).status).toBe(404);
  await request('checks', validator, {});
  expect(await failures()).toEqual(expected);
  const own = async (user: number) => (await (await request('dashboard', user)).json()).mine;
  expect(await own(1)).toEqual([expect.objectContaining({ ref, state: 'invalid', feedback: expect.stringContaining('screenshots') })]);
  expect(await own(2)).toEqual([expect.objectContaining({ ref: java, state: 'invalid', feedback: expect.stringContaining('baseGame') })]);
  db.prepare('UPDATE java_submissions SET feedback=?').run(
    'Check that the ID, version and games match the manifest, and that the JAR and source have the same manifest.');
  expect(await failures()).toEqual(expected);
  db.prepare('UPDATE java_submissions SET feedback=?').run('unrecognised private text');
  db.exec('UPDATE submissions SET created=unixepoch()-604800');
  expect(await failures()).toEqual([{ ...expected[0], reason: 'unknown' }]);
  db.exec('UPDATE java_submissions SET created=unixepoch()-604801');
  expect(await failures()).toEqual([]);
});

it('keeps only the newest 64 failures independently of the review queue', async () => {
  const { env, request, db, submit } = harness();
  env.MOD_DESK_TOKEN = desk;
  const { ref } = await submit();
  const bad = Buffer.alloc(80);
  const { ref: invalid } = await (await request('submissions', 2, { ...payload([bad]), mod: 'broken' })).json();
  expect((await request('files/' + invalid + '/0', 2, bad)).status).toBe(400);
  db.prepare(`WITH RECURSIVE ages(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ages WHERE n<65)
    INSERT INTO submissions(ref,created,account,login,mod,version,version_key,base_game,kind,sha256,files,bytes,
      notes,licence,provenance,state,feedback)
    SELECT 'older-'||n,created-n,account,login,mod,version,version_key,base_game,kind,sha256,files,bytes,
      notes,licence,provenance,state,feedback FROM submissions,ages WHERE ref=?`).run(invalid);
  const { queue, failed } = await (await request('desk', desk)).json();
  expect(queue).toEqual([{ ref, kind: 'MUSIC', created: expect.any(Number), state: 'review' }]);
  expect(failed).toHaveLength(64);
  expect(failed[0]).toMatchObject({ ref: invalid, reason: 'upload' });
  expect(failed.at(-1).ref).toBe('older-63');
});

it('lists approvals from the last 30 days with nothing private, on their own limit', async () => {
  const { env, request, db, submit } = harness();
  env.MOD_DESK_TOKEN = desk;
  const { ref, approve } = await submit();
  const feed = async () => (await request('desk', desk)).json();
  expect((await feed()).approved).toEqual([]);
  await request('decide/' + ref, 12, approve);
  const files = [jarFile(), sourceZip()];
  const { ref: java } = await (await request('java/submissions', 2, javaPayload(files))).json();
  for (const [i, bytes] of files.entries()) await request('java/files/' + java + '/' + i, 2, bytes);
  const digests = { sha256: hash(files[0]), sourceSha256: hash(files[1]) };
  await request('java/checks/' + java, validator, { passed: true, ...digests, facts });
  await request('java/decide/' + java, 12, { decision: 'approved', ...digests, sourceRead: true, buildTested: true, rights: true, buildSha256: 'c'.repeat(64) });
  db.prepare('UPDATE submissions SET reviewed=reviewed-60 WHERE ref=?').run(ref);
  expect((await feed()).approved).toEqual([
    { ref: java, created: expect.any(Number), kind: 'JAVA', mod: 'demo-mod', version: '1.0.0' },
    { ref, created: expect.any(Number), kind: 'MUSIC', mod: 'sky-music', version: '1.0.0' }]);
  // Hidden, withdrawn and declined mods stay private.
  db.prepare("INSERT INTO java_visibility (mod,submission,hidden,changed_by,reason) VALUES ('demo-mod',?,1,'12','x')").run(java);
  db.prepare("UPDATE submissions SET state='withdrawn' WHERE ref=?").run(ref);
  expect((await feed()).approved).toEqual([]);
  db.prepare("UPDATE submissions SET state='approved' WHERE ref=?").run(ref);
  db.prepare(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<70)
    INSERT INTO submissions(ref,created,account,login,mod,version,version_key,base_game,kind,sha256,files,bytes,notes,licence,provenance,state,reviewed)
    SELECT 'more-'||i,created,account,login,mod||i,version,version_key,base_game,kind,sha256,files,bytes,notes,licence,provenance,'approved',reviewed-i
    FROM submissions,n WHERE ref=?`).run(ref);
  const waiting = await submit(2, 9, { mod: 'waiting' });
  const { approved, queue } = await feed();
  expect(approved).toHaveLength(64);
  expect(approved[0].ref).toBe(ref);
  expect(queue.map((item: { ref: string }) => item.ref)).toEqual([waiting.ref]);
  db.exec('UPDATE submissions SET reviewed=unixepoch()-2592001');
  expect((await feed()).approved).toEqual([]);
});
