import { expect, it } from 'vitest';
import { exporter, harness, hash, javaExporter, origin, shot, validator } from './harness';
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
  expect(await queue()).toEqual([{ ref: pack.ref, kind: 'MUSIC', created: expect.any(Number) }]);
  const listing = 'java/desk/' + ref;
  const asset = 'java/files/' + ref + '/';
  for (const path of [listing, asset + 0]) expect((await request(path, desk)).status).toBe(404);
  await request('java/checks/' + ref, validator, { passed: true, sha256: hash(files[0]), sourceSha256: hash(files[1]), facts });
  env.PUBLIC_MOD_JAVA_ENABLED = 'false';
  expect(await queue()).toHaveLength(2);
  const row = await (await request(listing, desk)).json();
  expect(row).toMatchObject({ ref, kind: 'JAVA', account: '2', login: 'user-2', facts, files: javaPayload(files).files });
  expect(Object.keys(row).sort()).toEqual('account created facts files games kind licence login mod notes provenance ref repository state version'.split(' '));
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
