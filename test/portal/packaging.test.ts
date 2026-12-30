import { expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run as runJava } from '../../scripts/java-mods.mjs';
import { run as runPacks } from '../../scripts/mod-portal.mjs';
import { inspectSource } from '../../scripts/java/inspect.mjs';
import { validFacts } from '../../src/lib/java-submission';
import { javaIssues, packIssues, uploadFailure } from '../../portal/check-feedback';
import { exporter, harness, hash, javaExporter, origin, pack, payload, shot, validator } from './harness';
import { jarFile, javaPayload, sourceZip, zip } from './java-fixtures';

const desk = 'd'.repeat(40);
const repairer = 'r'.repeat(40);
function setup(on = true) {
  const h = harness();
  Object.assign(h.env, { MOD_DESK_TOKEN: desk, MOD_REPAIR_TOKEN: repairer, MOD_PACKAGING_ENABLED: on ? 'true' : undefined });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => h.request(new URL(url).pathname.slice(10),
    new Headers(init.headers).get('authorization')!.slice(7), init.body ? JSON.parse(String(init.body)) : undefined));
  const operator = { MOD_PORTAL_ORIGIN: origin, MOD_VALIDATOR_TOKEN: validator, MOD_JAVA_EXPORT_TOKEN: javaExporter };
  const body = async (path: string, actor?: number | string, data?: object) => (await h.request(path, actor, data)).json();
  const mine = async (user = 1) => (await body('dashboard', user)).mine[0];
  async function sendJava(files: (Buffer | null)[], changes = {}) {
    const { ref, error } = await body('java/submissions', 1, { ...javaPayload([sourceZip()]),
      files: files.map(f => f && { size: f.length, sha256: hash(f) }), ...changes });
    if (error) throw new Error(error);
    for (const [i, bytes] of files.entries()) if (bytes) expect((await h.request('java/files/' + ref + '/' + i, 1, bytes)).status).toBe(200);
    return ref as string;
  }
  const check = () => runJava('check', undefined, operator);
  return { ...h, body, mine, sendJava, check, operator };
}
const digest = (bytes: Buffer) => ({ size: bytes.length, sha256: hash(bytes) });

it('takes just a project, repairs it beside the original and has a reviewer look at both', async () => {
  const h = setup();
  const broken = sourceZip([], { version: '1.0.1' });
  const ref = await h.sendJava([null, broken]);
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'checking', feedback: null, packaging: { state: 'needed', question: null } });
  // Our reasons can quote the submission, so they never reach the public, the creator or the feed.
  expect(Object.keys((await h.mine()).packaging).sort()).toEqual(['answer', 'changes', 'question', 'state']);
  expect((await h.body('dashboard')).queue).toEqual([{ ref, created: expect.any(Number), kind: 'JAVA', state: 'checking' }]);
  expect(await h.body('desk', desk)).toEqual({ queue: [{ ref, created: expect.any(Number), kind: 'JAVA', state: 'packaging' }], failed: [], approved: [] });
  const listing = await h.body('java/desk/' + ref, desk);
  expect(listing).toMatchObject({ state: 'checking', facts: null, files: [null, digest(broken)],
    packaging: { state: 'needed', reason: 'identity', detail: expect.stringContaining('1.0.1'), attempt: 0 } });
  // It waits for us, not for the checker.
  expect((await h.body('java/checks', validator, {})).refs).toEqual([]);

  const good = sourceZip();
  const job = { replaces: hash(broken), file: digest(good), changes: ['Set the version to 1.0.0'], diff: '-version: 1.0.1\n+version: 1.0.0' };
  for (const actor of [desk, validator, exporter, 1, 12]) expect((await h.request('java/repairs/' + ref, actor, job)).ok).toBe(false);
  expect((await h.request('java/repairs/' + ref, repairer, { ...job, replaces: hash(pack()) })).status).toBe(409);
  expect((await h.request('java/repairs/' + ref, repairer, { ...job, diff: '' })).status).toBe(400);
  expect((await h.request('java/repairs/' + ref, repairer, { ...job, listing: { provenance: 'Trust me' } })).status).toBe(400);
  expect((await h.request('repairs/' + ref, repairer, job)).status).toBe(409);
  expect((await h.request('java/repairs/' + ref, repairer, job)).status).toBe(201);
  expect((await h.request('java/repairs/' + ref, repairer, good)).status).toBe(200);
  expect((await h.request('java/repairs/' + ref, repairer, good)).status).toBe(409);
  await h.check();
  const item = await h.mine();
  expect(item).toMatchObject({ state: 'review', packaging: { state: 'done', changes: ['Set the version to 1.0.0'] } });

  const [review] = (await h.body('dashboard', 12)).reviews;
  expect(review.packaging).toMatchObject({ original: [null, digest(broken)], diff: job.diff });
  const file = async (path: string, actor: number | string) => Buffer.from(await (await h.request(path, actor)).arrayBuffer());
  for (const actor of [12, desk]) {
    expect(await file('java/files/' + ref + '/1', actor)).toEqual(good);
    expect(await file('java/originals/' + ref, actor)).toEqual(broken);
  }
  expect((await h.request('java/originals/' + ref, 2)).status).toBe(403);
  const approve = { decision: 'approved', sha256: hash(good), sourceSha256: hash(good), sourceRead: true, buildTested: true, rights: true, buildSha256: hash(pack()) };
  expect((await h.request('java/decide/' + ref, 12, approve)).status).toBe(409);
  expect((await h.request('java/decide/' + ref, 12, { ...approve, repairSeen: true })).status).toBe(200);
  // The export carries the copy we reviewed, never the one it replaced.
  expect(await file('java/files/' + ref + '/1', javaExporter)).toEqual(good);
  // Withdrawing it clears both copies and gives the space back.
  await h.request('java/withdraw/' + ref, 12, { sha256: hash(good), reason: 'Recalled' });
  expect(h.objects.size).toBe(2);
  await h.request('java/checks', validator, {});
  expect(h.objects.size).toBe(0);
  expect((await h.body('dashboard', 12)).usage.bytes).toBe(0);
});

it('keeps a failed data pack, and lets a repair correct only what the manifest says', async () => {
  const h = setup();
  const { ref } = await h.body('submissions', 1, payload());
  await h.request('files/' + ref + '/0', 1, pack());
  const fail = { sha256: hash(pack()), passed: false, issue: 'pack', detail: 'Missing mod asset: \u001b[31m<b>x</b>\u202e' };
  expect((await h.request('checks/' + ref, validator, fail)).status).toBe(200);
  expect((await h.request('checks/' + ref, validator, fail)).status).toBe(409);
  expect((await h.body('desk/' + ref, desk)).packaging).toMatchObject({ reason: 'pack', detail: 'Missing mod asset: ?[31m<b>x</b>?' });
  // It can still be declined, but never approved like this.
  expect((await h.request('decide/' + ref, 12, { decision: 'approved', sha256: hash(pack()), tested: true, repairSeen: true })).status).toBe(409);
  for (let n = 1; n <= 5; n++) {
    const job = { replaces: hash(pack(n - 1)), file: digest(pack(n)), changes: ['Try ' + n], diff: '+' + n, listing: { version: '1.0.' + n } };
    expect((await h.request('repairs/' + ref, repairer, job)).status).toBe(201);
    expect((await h.request('repairs/' + ref, repairer, pack(n))).status).toBe(200);
    // The checker looks at every copy, and only its answer opens the next try.
    expect((await h.request('repairs/' + ref, repairer, job)).status).toBe(409);
    expect((await h.request('checks/' + ref, validator, { ...fail, sha256: hash(pack(n)) })).status).toBe(200);
  }
  expect(await h.mine()).toMatchObject({ version: '1.0.5', state: 'checking', notes: 'New music', files: [{ sha256: hash(pack(5)), fix: 5 }] });
  expect((await h.request('repairs/' + ref, repairer, { replaces: hash(pack(5)), file: digest(pack(6)), changes: ['x'], diff: 'x' })).status).toBe(409);
  expect(Buffer.from(await (await h.request('originals/' + ref, 12)).arrayBuffer())).toEqual(pack());
  await h.request('cancel/' + ref, 1, {});
  await h.request('checks', validator, {});
  expect(h.objects.size).toBe(0);
});

it('drops a repair whose bytes don’t match and leaves the submission as it was', async () => {
  const h = setup();
  const { ref } = await h.submit();
  const job = { replaces: hash(pack()), file: digest(pack(1)), changes: ['Tidy'], diff: '+x' };
  expect((await h.request('repairs/' + ref, repairer, job)).status).toBe(201);
  expect((await h.request('repairs/' + ref, repairer, pack(2))).status).toBe(400);
  expect(await h.mine()).toMatchObject({ state: 'review', files: [digest(pack())] });
  // The creator cancels while a repair is on its way.
  await h.request('repairs/' + ref, repairer, job);
  await h.request('cancel/' + ref, 1, {});
  expect((await h.request('repairs/' + ref, repairer, pack(1))).status).toBe(409);
  expect((await h.mine()).state).toBe('cancelled');
});

it('sends back only an archive that isn’t safe to open', async () => {
  const h = setup();
  await h.sendJava([null, zip([{ name: '../x', data: 'x' }])]);
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'invalid', packaging: null, feedback: expect.stringContaining('can’t open this file safely') });
  expect((await h.body('desk', desk)).failed).toEqual([expect.objectContaining({ reason: 'unsafe' })]);
});

it('drops the old advice for anything we now fix, and keeps it where the creator has to act', async () => {
  const h = setup(false);
  await h.sendJava([jarFile({}, [], { version: '2.0.0' }), sourceZip()]);
  await h.check();
  const { feedback, created } = await h.mine();
  expect(feedback).toContain('don’t agree');
  h.env.MOD_PACKAGING_ENABLED = 'true';
  expect(await h.mine()).toMatchObject({ state: 'invalid', feedback: null, again: true, created });
  const earlier = ['Check that the ID, version and games match the manifest in both the JAR and the source.',
    'Check that the ID, version and games match the manifest, and that the JAR and source have the same manifest.'];
  const all = [...Object.entries(packIssues), ...Object.entries(javaIssues), ['upload', uploadFailure], ['identity', earlier[0]], ['identity', earlier[1]], ['unknown', 'Something else.']];
  for (const [code, text] of all) {
    h.db.prepare('UPDATE java_submissions SET feedback=?').run(text);
    const card = await h.mine();
    if (['unsafe', 'upload', 'unknown'].includes(code)) expect([code, card.feedback, card.again]).toEqual([code, text, undefined]);
    else expect([code, card.feedback, card.again]).toEqual([code, null, true]);
  }
  // A reviewer's words are for the creator, whatever they say.
  h.db.prepare("UPDATE java_submissions SET state='changes',feedback=?").run(javaIssues.source);
  expect(await h.mine()).toMatchObject({ feedback: javaIssues.source });
});

it('ignores a JAR from another build and says so in the facts', async () => {
  const h = setup();
  for (const jar of [jarFile({}, [], { version: '0.9.0' }), Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(90)])]) {
    const ref = await h.sendJava([jar, sourceZip()]);
    await h.check();
    expect(await h.mine()).toMatchObject({ state: 'review' });
    expect((await h.body('java/desk/' + ref, desk)).facts).toMatchObject({ basis: 'source', classes: 0, javaFiles: 1 });
    await h.request('java/cancel/' + ref, 1, {});
  }
});

it('keeps a manifest the game would refuse for our repair', () => {
  expect(() => inspectSource(jarFile(), sourceZip([], { authors: null, dependencies: null }))).toThrow('openggf-mod.yaml: authors, dependencies are missing');
  expect(() => inspectSource(jarFile(), sourceZip())).not.toThrow();
});

it('still checks a project it accepted without a JAR after packaging is switched off', async () => {
  const h = setup();
  await h.sendJava([null, sourceZip()]);
  h.env.MOD_PACKAGING_ENABLED = undefined;
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'review' });
});

it('reads uses from source text', () => {
  const code = `package demo; import java.net.*; import java.nio.file.Files;
    // java.lang.reflect.Method in a comment
    class A { void a() { new Thread(() -> System.exit(0)); String u = "https://x.invalid/a"; java.lang.ProcessBuilder p; } }`;
  const { facts } = inspectSource(null, sourceZip([{ name: 'demo-mod/src/main/java/demo/Ünïcode.java', data: code }]));
  expect(validFacts(facts)).toBe(true);
  expect(Object.keys(facts.uses).sort()).toEqual(['exit', 'files', 'network', 'processes', 'threads']);
  expect(facts.addresses).toEqual(['https://x.invalid/a']);
});

it('asks a creator once and takes the answer without a new upload', async () => {
  const h = setup();
  const { ref } = await h.submit();
  expect((await h.request('ask/' + ref, 1, { question: 'Hi' })).status).toBe(403);
  expect((await h.request('answer/' + ref, 1, { answer: 'Early' })).status).toBe(409);
  expect((await h.request('ask/' + ref, 12, { question: 'Who drew the title screen?' })).status).toBe(200);
  expect((await h.request('ask/' + ref, 12, { question: 'And another thing' })).status).toBe(409);
  expect((await h.mine()).packaging).toMatchObject({ question: 'Who drew the title screen?', answer: null });
  expect((await h.request('answer/' + ref, 2, { answer: 'Me' })).status).toBe(409);
  expect((await h.request('answer/' + ref, 1, { answer: 'My sister did.' })).status).toBe(200);
  expect((await h.request('answer/' + ref, 1, { answer: 'Changed' })).status).toBe(409);
  expect((await h.body('dashboard', 12)).reviews[0].packaging).toMatchObject({ answer: 'My sister did.' });
  expect((await h.request('decide/' + ref, 12, { decision: 'approved', sha256: hash(pack()), tested: true })).status).toBe(200);
});

it('lets creators read back only their own approved pictures', async () => {
  const h = setup();
  const { ref } = await h.body('submissions', 1, payload([pack(), shot]));
  await h.request('files/' + ref + '/0', 1, pack());
  await h.request('files/' + ref + '/1', 1, shot);
  await h.request('checks/' + ref, validator, { sha256: hash(pack()), passed: true });
  expect((await h.request('files/' + ref + '/1', 1)).status).toBe(404);
  await h.request('decide/' + ref, 12, { decision: 'approved', sha256: hash(pack()), tested: true });
  expect(Buffer.from(await (await h.request('files/' + ref + '/1', 1)).arrayBuffer())).toEqual(shot);
  expect((await h.request('files/' + ref + '/1', 2)).status).toBe(404);
  expect((await h.request('files/' + ref + '/0', 1)).status).toBe(403);
});

it('changes nothing until it is switched on, and keeps the repair secret in its place', async () => {
  const h = setup(false);
  await expect(h.sendJava([null, sourceZip()])).rejects.toThrow('Add the JAR you built.');
  const ref = await h.sendJava([jarFile({}, [], { version: '2.0.0' }), sourceZip()]);
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'invalid', feedback: expect.stringContaining('don’t agree') });
  expect((await h.body('dashboard', 1)).packaging).toBe(false);
  expect((await h.request('java/repairs/' + ref, repairer, {})).status).toBe(403);
  for (const path of ['desk', 'export', 'dashboard', 'java/export', 'originals/' + ref]) expect((await h.request(path, repairer)).status).toBe(403);
  for (const path of ['checks', 'decide/' + ref, 'ask/' + ref, 'submissions']) expect((await h.request(path, repairer, {})).status).toBe(403);
  for (const same of [desk, validator, exporter, javaExporter]) {
    h.env.MOD_REPAIR_TOKEN = same;
    expect((await h.request('repairs/' + ref, same, {})).ok).toBe(false);
  }
});

it('gives the SDK’s own words to a portal that can use them', async () => {
  const kit = mkdtempSync(join(tmpdir(), 'openggf-kit-'));
  try {
    writeFileSync(join(kit, 'ggfmod'), "echo 'ERROR CATALOGUE_REJECTED Missing mod asset: art/a.png'\nexit 1");
    const h = setup();
    const { ref } = await h.body('submissions', 1, payload());
    await h.request('files/' + ref + '/0', 1, pack());
    await runPacks('check', kit, undefined, h.operator);
    expect((await h.body('desk/' + ref, desk)).packaging).toMatchObject({ reason: 'pack', detail: 'Missing mod asset: art/a.png' });
  } finally { rmSync(kit, { recursive: true }); }
});

it('publishes the name they typed, and shows it to reviewers beside their GitHub account', async () => {
  const h = setup();
  const sent = sourceZip([], { authors: '[Old Name]' });
  const authors = ['Sky Dreamer', 'Smith, Jr.'];
  const ref = await h.sendJava([null, sent], { authors: [' Sky Dreamer ', 'Smith, Jr.'] });
  expect(await h.mine()).toMatchObject({ authors, files: [null, digest(sent)] });
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'checking', feedback: null, packaging: { state: 'needed' } });
  const listing = await h.body('java/desk/' + ref, desk);
  expect(listing).toMatchObject({ authors, login: 'user-1', files: [null, digest(sent)], packaging: { reason: 'identity', detail: 'Players should see: Sky Dreamer, Smith, Jr.' } });
  const good = sourceZip([], { authors: "['Sky Dreamer', 'Smith, Jr.']" });
  const job = { replaces: hash(sent), file: digest(good), changes: ['Set the display name'], diff: '+authors' };
  expect((await h.request('java/repairs/' + ref, repairer, { ...job, listing: { authors: ['Other'] } })).status).toBe(400);
  expect((await h.request('java/repairs/' + ref, repairer, job)).status).toBe(201);
  expect((await h.request('java/repairs/' + ref, repairer, good)).status).toBe(200);
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'review', authors });
  const [review] = (await h.body('dashboard', 12)).reviews;
  expect(review).toMatchObject({ authors, login: 'user-1', account: '1', files: [null, { ...digest(good), fix: 1 }], packaging: { original: [null, digest(sent)] } });
  expect(JSON.stringify(review.files)).not.toContain('Sky');
  // Nobody else sees the account, before or after approval.
  await h.request('java/decide/' + ref, 12, { decision: 'approved', sha256: hash(good), sourceSha256: hash(good), sourceRead: true, buildTested: true, rights: true, buildSha256: hash(pack()), repairSeen: true });
  for (const [path, actor] of [['dashboard'], ['dashboard', 2], ['releases/' + hash(pack()), 12], ['java/export', javaExporter], ['java/candidates/' + ref, javaExporter], ['desk', desk]] as [string, (string | number)?][])
    expect(JSON.stringify(await h.body(path, actor))).not.toContain('user-1');
});

it('waits for a checker that reads names, and asks for our help when nobody gave one', async () => {
  const h = setup();
  const { ref } = await h.body('submissions', 1, { ...payload(), authors: ['Ada'] });
  await h.request('files/' + ref + '/0', 1, pack());
  const passed = { sha256: hash(pack()), passed: true };
  expect((await h.request('checks/' + ref, validator, passed)).status).toBe(409);
  expect(await h.mine()).toMatchObject({ state: 'checking', packaging: null });
  expect(await (await h.request('checks/' + ref, validator, { ...passed, authors: null })).json()).toEqual({ state: 'packaging' });
  await h.request('cancel/' + ref, 1, {});
  // Sent before we asked. The names in the file are fine.
  await h.sendJava([null, sourceZip()]);
  await h.check();
  expect(await h.mine()).toMatchObject({ state: 'review' });
  expect(await h.mine()).not.toHaveProperty('authors');
  await h.request('java/cancel/' + (await h.mine()).ref, 1, {});
  const nobody = await h.sendJava([null, sourceZip([], { authors: '[]' })]);
  await h.check();
  expect((await h.body('java/desk/' + nobody, desk)).packaging.detail).toBe('Nobody has said which name players should see.');
});

it('refuses names the game or a reader would trip over, and keeps none without repairs', async () => {
  const h = setup();
  for (const authors of [[], [''], ['a\nb'], ['a\u202eb'], ['\u0007'], ['x'.repeat(193)], Array(33).fill('x'), 'Ada', [1], null]) {
    const answer = await h.request('submissions', 1, { ...payload(), authors });
    expect([answer.status, (await answer.json()).error]).toEqual([400, expect.stringContaining('name players will see')]);
  }
  const off = setup(false);
  const { ref } = await off.body('submissions', 1, { ...payload(), authors: ['Ada'] });
  expect(await off.mine()).not.toHaveProperty('authors');
  await off.request('files/' + ref + '/0', 1, pack());
  expect((await off.request('checks/' + ref, validator, { sha256: hash(pack()), passed: true })).status).toBe(200);
});
