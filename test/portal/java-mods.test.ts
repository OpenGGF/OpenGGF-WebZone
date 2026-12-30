import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { kinds } from '../../src/lib/mod-catalogue';
import { maxSource } from '../../src/lib/java-submission';
import { maxPack, problem, statuses } from '../../src/lib/mod-submission';
import { exporter, harness, hash, javaExporter, origin, pack, payload, shot, validator } from './harness';
import { facts, jarFile, javaPayload, sourceZip } from './java-fixtures';

type Harness = ReturnType<typeof harness>;
const builtSha = (n = 0) => hash(Buffer.from('our build ' + n));

async function submitJava(h: Harness, actor = 1, n = 0, changes = {}, checked = true) {
  const files = [jarFile({ strings: ['https://example.invalid/' + n] }), sourceZip([{ name: 'demo-mod/README.md', data: String(n) }])];
  const response = await h.request('java/submissions', actor, javaPayload(files, changes));
  const { ref } = await response.json();
  if (!ref) return { status: response.status, ref: '', sha256: '', sourceSha256: '', approve: {} };
  for (const [i, bytes] of files.entries()) expect((await h.request('java/files/' + ref + '/' + i, actor, bytes)).status).toBe(200);
  const [sha256, sourceSha256] = files.map(hash);
  if (checked) expect((await h.request('java/checks/' + ref, validator, { sha256, sourceSha256, passed: true, facts })).status).toBe(200);
  const approve = { decision: 'approved', sha256, sourceSha256, sourceRead: true, buildTested: true, rights: true, buildSha256: builtSha(n) };
  return { status: 201, ref, sha256, sourceSha256, approve };
}
const body = async (response: Response | Promise<Response>) => (await response).json();

it('adds tables without changing anything the live portal already uses', () => {
  const schema = (count: number) => {
    const db = new DatabaseSync(':memory:');
    for (const file of readdirSync('migrations').sort().slice(0, count)) db.exec(readFileSync('migrations/' + file, 'utf8'));
    const rows = db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY name').all();
    db.close();
    return rows;
  };
  const before = schema(2);
  const after = schema(3);
  expect(after).toEqual(expect.arrayContaining(before));
  const added = after.filter(row => !before.some(old => old.name === row.name));
  // No new trigger or index may touch an existing table.
  expect(added.filter(row => ['trigger', 'index', 'table'].includes(String(row.type))).every(row => String(row.tbl_name).startsWith('java_')))
    .toBe(true);
  expect(readFileSync('migrations/0003_java_mods.sql', 'utf8')).not.toMatch(/\b(ALTER|DROP|INSERT|DELETE FROM)\b/);
});

it('requires both files, their limits, the games and the same rights as a data pack before any upload', async () => {
  const { request, env, objects } = harness();
  const draft = javaPayload();
  const size = (index: number, bytes: number) => ({ files: draft.files.map((f, i) => i === index ? { ...f, size: bytes } : f) });
  for (const change of [
    { rights: false }, { files: draft.files.slice(0, 1) }, { files: [draft.files[0], draft.files[0]] }, { games: [] }, { games: 's2' },
    { games: ['s2', 's2'] }, { games: ['constructor'] }, { games: ['own', 's2'] }, { mod: '../x' }, { version: '1' }, { notes: '' },
    { provenance: ' ' }, { licence: '' }, size(0, maxPack + 1), size(1, maxSource + 1),
    { repository: 'http://git.invalid/x' }, { repository: 'javascript:alert(1)' }, { repository: 'https://user:pass@git.invalid/x' },
    { repository: 'https://git.invalid/\u202ex' }, { repository: 'https://git.invalid:8443/x' }, { repository: 7 },
    { files: [...draft.files, ...[1, 2, 3, 4].map(n => ({ size: 100, sha256: hash(Buffer.from([n])) }))] },
  ]) expect((await request('java/submissions', 1, { ...draft, ...change })).status, JSON.stringify(change)).toBe(400);
  expect((await request('java/submissions', undefined, draft)).status).toBe(403);
  expect((await request('java/submissions', undefined, draft, { origin, 'x-mod-portal': '1' })).status).toBe(401);
  env.PUBLIC_MOD_JAVA_ENABLED = 'false';
  expect((await request('java/submissions', 1, draft)).status).toBe(403);
  expect((await request('submissions', 1, payload())).status).toBe(201);
  delete env.PUBLIC_MOD_JAVA_ENABLED;
  expect((await request('java/submissions', 1, draft)).status).toBe(403);
  env.PUBLIC_MOD_JAVA_ENABLED = 'true';
  expect((await request('java/submissions', 1, { ...draft, repository: '' })).status).toBe(201);
  expect(objects.size).toBe(0);
});

it('keeps the JAR, source and screenshots private and separate from data packs', async () => {
  const { request, objects } = harness();
  const files = [jarFile(), sourceZip(), shot];
  const { ref } = await body(request('java/submissions', 1, javaPayload(files)));
  const at = (i: number) => 'java/files/' + ref + '/' + i;
  expect((await request(at(0), 2, files[0])).status).toBe(409);
  expect((await request(at(1), 1, files[1])).status).toBe(409);
  expect((await request('files/' + ref + '/0', 1, files[0])).status).toBe(409);
  for (const [i, bytes] of files.entries()) expect((await request(at(i), 1, bytes)).status).toBe(200);
  expect([...objects.keys()].sort()).toEqual(['1.png', 'mod.jar', 'source.zip'].map(n => 'java/' + ref + '/' + n));
  expect(await body(request('dashboard'))).toEqual({ queue: [{ ref, kind: 'JAVA', state: 'checking', created: expect.any(Number) }] });
  for (const [actor, status] of [[1, 403], [2, 403], [12, 404], [exporter, 403], [javaExporter, 404], [validator, 200]] as const)
    expect((await request(at(1), actor)).status).toBe(status);
  const source = await request(at(1), validator);
  expect(source.headers.get('content-disposition')).toBe('attachment; filename="' + ref + '-source.zip"');
  expect(source.headers.get('content-security-policy')).toContain('sandbox');
  expect(Buffer.from(await source.arrayBuffer())).toEqual(files[1]);
  const [sha256, sourceSha256] = files.map(hash);
  const result = { sha256, sourceSha256, passed: true, facts };
  const send = (data: object, actor: string = validator) => request('java/checks/' + ref, actor, data);
  for (const bad of [{ facts: undefined }, { facts: { ...facts, safe: 'yes' } }, { facts: { ...facts, uses: { magic: { count: 1, examples: ['x'] } } } },
    { facts: { ...facts, api: 'x\ny' } }, { facts: { ...facts, addresses: Array(13).fill('x') } }, { sourceSha256: undefined },
    { passed: false }, { passed: false, issue: 'toString' }]) expect((await send({ ...result, ...bad })).status).toBe(400);
  expect((await send(result, exporter)).status).toBe(403);
  expect((await send(result, javaExporter)).status).toBe(403);
  expect((await send({ ...result, sourceSha256: sha256 })).status).toBe(409);
  expect((await send(result)).status).toBe(200);
  expect((await send(result)).status).toBe(409);
  const review = (await body(request('dashboard', 12))).reviews[0];
  expect(review).toMatchObject({ ref, kind: 'JAVA', games: ['s1', 's2'], facts, repository: 'https://git.invalid/demo-mod' });
  for (const i of [0, 1, 2]) expect((await request(at(i), 12)).status).toBe(200);
  expect((await request(at(1), 1)).status).toBe(403);
  const mine = (await body(request('dashboard', 1))).mine[0];
  expect(mine).toMatchObject({ ref, kind: 'JAVA', state: 'review' });
  expect(mine.facts).toBeUndefined();
});

it('needs every reviewer statement and our own build before approval, in the API and in the database', async () => {
  const h = harness();
  const { ref, approve } = await submitJava(h);
  const decide = (data: object, actor: number | string = 12) => h.request('java/decide/' + ref, actor, data);
  for (const missing of ['sourceRead', 'buildTested', 'rights', 'buildSha256', 'sourceSha256']) {
    expect((await decide({ ...approve, [missing]: undefined })).status).toBe(400);
    expect((await decide({ ...approve, [missing]: 'true' })).status).toBe(400);
  }
  expect((await decide({ ...approve, sourceSha256: approve.sha256 })).status).toBe(409);
  // The data-pack decision can't reach a Java mod, with or without its own tick.
  expect((await h.request('decide/' + ref, 12, { ...approve, tested: true })).status).toBe(409);
  for (const actor of [1, validator, exporter, javaExporter]) expect((await decide(approve, actor)).status).toBe(403);
  expect(() => h.db.exec("UPDATE java_submissions SET state='approved'")).toThrow(/CHECK/);
  expect((await decide({ ...approve, decision: 'changes' })).status).toBe(400);
  expect((await decide(approve)).status).toBe(200);
  expect(h.db.prepare('SELECT state,reviewer,source_read,build_tested,build_sha256 FROM java_submissions').get())
    .toEqual({ state: 'approved', reviewer: '12', source_read: 1, build_tested: 1, build_sha256: approve.buildSha256 });
  const own = await submitJava(h, 12, 1, { mod: 'own-mod' });
  expect((await h.request('java/decide/' + own.ref, 12, own.approve)).status).toBe(409);
  h.env.MOD_ADMINS = '12';
  expect((await h.request('java/decide/' + own.ref, 12, own.approve)).status).toBe(200);
});

it('never lets a Java mod into the data-pack checks, export or files, whatever its state', async () => {
  const h = harness();
  const { ref, approve } = await submitJava(h);
  const data = await h.submit(2, 1);
  await h.request('decide/' + data.ref, 12, data.approve);
  h.db.prepare('UPDATE java_submissions SET source_read=1,build_tested=1,build_sha256=?').run(approve.buildSha256 as string);
  for (const state of Object.keys(statuses)) for (const hidden of [0, 1]) {
    h.db.prepare('UPDATE java_submissions SET state=?').run(state);
    h.db.prepare("INSERT INTO java_visibility (mod,submission,hidden,changed_by,reason) VALUES ('demo-mod',?,?,'12','x')").run(ref, hidden);
    expect(await body(h.request('export', exporter))).toEqual({ refs: [data.ref], withdrawn: [] });
    for (const actor of [exporter, validator]) {
      expect((await h.request('candidates/' + ref, actor)).status).toBe(404);
      expect((await h.request('files/' + ref + '/0', actor)).status).toBe(404);
    }
    expect((await h.request('files/' + ref + '/0', 12)).status).toBe(404);
    // The two export roles can't use each other's routes.
    expect((await h.request('java/export', exporter)).status).toBe(403);
    expect((await h.request('java/candidates/' + ref, exporter)).status).toBe(403);
    expect((await h.request('java/files/' + ref + '/1', exporter)).status).toBe(403);
    const ready = state === 'approved' && !hidden;
    expect((await body(h.request('java/export', javaExporter))).refs).toEqual(ready ? [ref] : []);
    expect((await h.request('java/candidates/' + ref, javaExporter)).status).toBe(ready ? 200 : 404);
    expect((await h.request('java/files/' + ref + '/1', javaExporter)).status).toBe(ready ? 200 : 404);
  }
  for (const path of ['export', 'candidates/' + data.ref, 'files/' + data.ref + '/0'])
    expect((await h.request(path, javaExporter)).status).toBe(403);
  expect((await h.request('java/candidates/' + data.ref, javaExporter)).status).toBe(404);
  h.db.exec("UPDATE java_submissions SET state='checking'");
  expect((await body(h.request('checks', validator, {}))).refs).toEqual([]);
  expect((await body(h.request('java/checks', validator, {}))).refs).toEqual([ref]);
  expect((await h.request('checks/' + ref, validator, { sha256: approve.sha256, passed: true })).status).toBe(409);
  // The signed gallery has no such type, and neither does the data-pack form.
  expect(Object.keys(kinds)).toEqual(['MUSIC', 'RESKIN', 'CAMPAIGN']);
  expect(problem({ ...payload(), kind: 'JAVA' } as never)).toBeTruthy();
  expect((await h.request('submissions', 2, { ...payload([pack(9)]), kind: 'JAVA' })).status).toBe(400);
});

it('closes the Java export unless it has its own long token', async () => {
  const { request, env } = harness();
  for (const token of [undefined, '', 'short']) {
    env.MOD_JAVA_EXPORT_TOKEN = token;
    expect((await request('java/export', token || 'x')).status).toBe(401);
    expect((await request('java/export', 'undefined')).status).toBe(401);
  }
  // A copied token keeps its first, narrower role.
  env.MOD_JAVA_EXPORT_TOKEN = exporter;
  expect((await request('java/export', exporter)).status).toBe(403);
  expect((await request('export', exporter)).status).toBe(200);
});

it('shares the open, daily and storage limits between both kinds', async () => {
  const h = harness();
  expect((await h.request('submissions', 1, payload())).status).toBe(201);
  expect((await submitJava(h, 1, 0, { mod: 'sky-music' })).status).toBe(429);
  const java = await submitJava(h, 1, 1);
  expect(java.status).toBe(201);
  expect((await submitJava(h, 1, 2, { mod: 'third' })).status).toBe(429);
  expect((await h.request('submissions', 1, { ...payload([pack(5)]), mod: 'third' })).status).toBe(429);
  expect((await h.request('java/cancel/' + java.ref, 2, {})).status).toBe(409);
  expect((await h.request('cancel/' + java.ref, 1, {})).status).toBe(409);
  for (let n = 3; n < 6; n++) {
    const last = n === 3 ? java : await submitJava(h, 1, n, {}, false);
    expect((await h.request('java/cancel/' + last.ref, 1, {})).status).toBe(200);
  }
  const fifth = await submitJava(h, 1, 7, {}, false);
  expect(fifth.status).toBe(201);
  expect((await h.request('java/cancel/' + fifth.ref, 1, {})).status).toBe(200);
  // Cancelled and failed tries don't use up the five, but they aren't endless.
  const sixth = await body(h.request('submissions', 1, { ...payload([pack(6)]), mod: 'sixth' }));
  expect((await h.request('cancel/' + sixth.ref, 1, {})).status).toBe(200);
  h.db.exec("UPDATE java_submissions SET state='expired'");
  expect((await h.request('submissions', 1, { ...payload([pack(6)]), mod: 'seventh' })).status).toBe(429);
  h.db.exec("UPDATE java_submissions SET state='cancelled'");
  expect((await body(h.request('dashboard', 12))).usage).toMatchObject({ open: 1 });
  h.db.exec('UPDATE java_submissions SET bytes=4294967296,cleared=0');
  expect((await h.request('submissions', 2, { ...payload([pack(7)]), mod: 'full' })).status).toBe(429);
  // The ordinary data-pack pass also clears finished Java files.
  await h.request('checks', validator, {});
  expect([...h.objects.keys()].filter(k => k.startsWith('java/'))).toEqual([]);
  expect((await h.request('submissions', 2, { ...payload([pack(7)]), mod: 'full' })).status).toBe(201);
});

it('gives an ID to one account and one kind of mod and never reuses a file', async () => {
  const h = harness();
  const data = await h.submit(1, 1);
  await h.request('decide/' + data.ref, 12, data.approve);
  expect((await submitJava(h, 1, 1, { mod: 'sky-music', version: '9.0.0' })).status).toBe(409);
  // Both are open before either is approved, so approval settles it.
  const race = await submitJava(h, 1, 2, { mod: 'shared' });
  const rival = await h.submit(2, 2, { mod: 'shared' });
  expect((await h.request('java/decide/' + race.ref, 12, race.approve)).status).toBe(200);
  expect((await h.request('decide/' + rival.ref, 12, rival.approve)).status).toBe(409);
  expect((await submitJava(h, 2, 3, { mod: 'shared', version: '2.0.0' })).status).toBe(409);
  expect((await submitJava(h, 1, 4, { mod: 'shared', version: '1.0.0' })).status).toBe(409);
  expect((await submitJava(h, 1, 2, { mod: 'copy' })).status).toBe(409);
  const next = await submitJava(h, 1, 5, { mod: 'shared', version: '1.10.0', games: ['own'] });
  expect((await h.request('java/decide/' + next.ref, 12, next.approve)).status).toBe(200);
  const states = h.db.prepare('SELECT ref,state FROM java_submissions ORDER BY version_key').all();
  expect(states).toEqual([{ ref: race.ref, state: 'superseded' }, { ref: next.ref, state: 'approved' }]);
  expect((await body(h.request('java/export', javaExporter))).refs).toEqual([next.ref]);
});

it('supports reports, hides and withdrawals by the submitted JAR or by our build', async () => {
  const h = harness();
  h.env.MOD_ADMINS = '12';
  const { ref, sha256, approve } = await submitJava(h);
  const reason = 'It stops at the title';
  expect((await h.request('reports', 2, { sha256, reason })).status).toBe(409);
  await h.request('java/decide/' + ref, 12, approve);
  const buildSha256 = builtSha();
  expect((await h.request('reports', 2, { sha256: buildSha256, reason })).status).toBe(201);
  expect((await h.request('reports', 2, { sha256, reason })).status).toBe(409);
  const [filed] = (await body(h.request('dashboard', 13))).reports;
  expect(filed).toMatchObject({ kind: 'JAVA', mod: 'demo-mod', sha256, reason });
  expect((await h.request('dismiss/' + filed.ref, 13, {})).status).toBe(409);
  expect((await h.request('java/dismiss/' + filed.ref, 13, {})).status).toBe(200);

  const digests = [sha256, buildSha256];
  const omitted = async () => (await body(h.request('omissions', undefined, { digests }, { origin, 'x-mod-portal': '1' }))).omitted.sort();
  const [managed] = (await body(h.request('dashboard', 12))).releases;
  expect(managed).toMatchObject({ kind: 'JAVA', ref, hidden: 0 });
  const change = { sha256, hidden: true, reason: 'Checking', visibilityId: managed.visibilityId };
  expect((await h.request('java/visibility/' + ref, 13, change)).status).toBe(403);
  expect((await h.request('visibility/' + ref, 12, change)).status).toBe(409);
  expect(await omitted()).toEqual([]);
  expect((await h.request('java/visibility/' + ref, 12, change)).status).toBe(200);
  expect(await omitted()).toEqual([...digests].sort());
  expect((await body(h.request('java/export', javaExporter))).refs).toEqual([]);
  const { visibilityId } = (await body(h.request('dashboard', 12))).releases[0];
  expect((await h.request('java/visibility/' + ref, 12, { ...change, hidden: false, visibilityId })).status).toBe(200);

  expect(await body(h.request('releases/' + buildSha256, 13))).toMatchObject({ kind: 'JAVA', ref, sha256, buildSha256 });
  await h.request('reports', 13, { sha256, reason });
  expect((await h.request('java/withdraw/' + ref, 13, { sha256, reason: 'Recalled' })).status).toBe(200);
  expect(await body(h.request('java/export', javaExporter)))
    .toEqual({ refs: [], withdrawn: [{ mod: 'demo-mod', version: '1.0.0', sha256, buildSha256 }] });
  expect(await body(h.request('export', exporter))).toEqual({ refs: [], withdrawn: [] });
  const admin = await body(h.request('dashboard', 12));
  expect(admin.reports).toEqual([]);
  expect((await body(h.request('dashboard', 1))).mine[0]).toMatchObject({ state: 'withdrawn', feedback: 'Recalled' });
  await h.request('java/checks', validator, {});
  expect(h.objects.size).toBe(0);
  expect((await submitJava(h, 2, 0, { mod: 'other' })).status).toBe(409);
});

it('refuses a build digest that belongs to any other release', async () => {
  const h = harness();
  const data = await h.submit(2, 1);
  await h.request('decide/' + data.ref, 12, data.approve);
  const first = await submitJava(h);
  const decide = (item: typeof first, buildSha256: unknown) => h.request('java/decide/' + item.ref, 12, { ...item.approve, buildSha256 });
  expect((await decide(first, data.sha256)).status).toBe(409);
  expect((await decide(first, builtSha())).status).toBe(200);
  const second = await submitJava(h, 1, 2, { mod: 'second' });
  for (const taken of [builtSha(), first.sha256, data.sha256]) expect((await decide(second, taken)).status).toBe(409);
  // An exact copy of the submitted JAR is a good result, not a conflict.
  expect((await decide(second, second.sha256)).status).toBe(200);
  await h.request('java/withdraw/' + first.ref, 12, { sha256: first.sha256, reason: 'x' });
  expect((await body(h.request('omissions', undefined, { digests: [data.sha256] }, { origin, 'x-mod-portal': '1' }))).omitted).toEqual([]);
});

it('keeps data packs moving when Java storage fails, and reports the fault to the Java check', async () => {
  const h = harness();
  const { ref } = await submitJava(h, 1, 0, {}, false);
  await h.request('java/cancel/' + ref, 1, {});
  const pending = await body(h.request('submissions', 2, payload()));
  await h.request('files/' + pending.ref + '/0', 2, pack());
  const remove = h.env.MOD_FILES.delete;
  h.env.MOD_FILES.delete = async () => { throw new Error('Storage unavailable'); };
  const checks = await h.request('checks', validator, {});
  expect(checks.status).toBe(200);
  expect((await checks.json()).refs).toEqual([pending.ref]);
  expect((await h.request('java/checks', validator, {})).status).toBe(503);
  expect(h.db.prepare('SELECT cleared FROM java_submissions').get()).toEqual({ cleared: 0 });
  h.env.MOD_FILES.delete = remove;
  expect((await h.request('java/checks', validator, {})).status).toBe(200);
  expect(h.objects.size).toBe(1);
});
