import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { build, sandbox, unpackKit } from '../../scripts/java-mod-build.mjs';
import { inspectFiles, run } from '../../scripts/java-mods.mjs';
import { run as runPacks } from '../../scripts/mod-portal.mjs';
import { repairFolder } from '../../scripts/mod-repair.mjs';
import { exporter, harness, hash, javaExporter, origin, pack, validator } from './harness';
import { readArchive } from '../../scripts/java/archive.mjs';
import { classFile, jarFile, javaPayload, manifest, sourceZip, zip } from './java-fixtures';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'java-mod-test-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function setup() {
  const backend = harness();
  const env = { MOD_PORTAL_ORIGIN: origin, MOD_VALIDATOR_TOKEN: validator, MOD_EXPORT_TOKEN: exporter, MOD_JAVA_EXPORT_TOKEN: javaExporter };
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    expect(init.redirect).toBe('error');
    const path = new URL(url).pathname.slice('/api/mods/'.length);
    paths.push(path);
    return backend.request(path, new Headers(init.headers).get('authorization')!.slice(7), init.body ? JSON.parse(String(init.body)) : undefined);
  });
  async function send(files: Buffer[], changes = {}) {
    const { ref } = await (await backend.request('java/submissions', 1, javaPayload(files, changes))).json();
    for (const [i, bytes] of files.entries()) await backend.request('java/files/' + ref + '/' + i, 1, bytes);
    return ref as string;
  }
  const mine = async () => (await (await backend.request('dashboard', 1)).json()).mine[0];
  return { ...backend, env, paths, send, mine };
}

it('checks real bytes in a separate process and sends the reviewer facts, not a verdict', async () => {
  const { env, send, request, mine } = setup();
  await send([jarFile({ calls: [['java/lang/System', 'exit', '(I)V']], types: ['java/net/Socket'] }), sourceZip()]);
  await run('check', undefined, env);
  expect((await mine()).state).toBe('review');
  const [review] = (await (await request('dashboard', 12)).json()).reviews;
  expect(review.facts.uses).toEqual({ exit: { count: 1, examples: ['java.lang.System.exit in demo.DemoMod'] },
    network: { count: 1, examples: ['java.net.Socket in demo.DemoMod'] } });
});

it.each<[string, Buffer[], object, string]>([
  ['a hostile JAR', [zip([{ name: '../../x', data: 'x' }]), sourceZip()], {}, 'accept the JAR'],
  ['a hostile source zip', [jarFile(), sourceZip([{ name: 'demo-mod/link', data: '/etc/passwd', mode: 0o120777 }])], {}, 'accept the source zip'],
  ['a bomb', [jarFile(), sourceZip([{ name: 'demo-mod/a', data: Buffer.alloc(60 * 1024 ** 2) }])], {}, 'accept the source zip'],
  ['another version', [jarFile(), sourceZip()], { version: '1.0.1' }, 'check the id, the version and baseGame'],
  ['a game the manifest does not name', [jarFile({}, [], { baseGame: 's2' }), sourceZip([], { baseGame: 's2' })], { games: ['s1', 's2'] }, 'check the id, the version and baseGame'],
  ['a standalone mod filed under a game', [jarFile({}, [], { type: 'standalone', baseGame: null }),
    sourceZip([], { type: 'standalone', baseGame: null })], {}, 'check the id, the version and baseGame'],
  ['source for another game', [jarFile(), sourceZip([], { baseGame: 's3k' })], {}, 'zip the same source'],
  ['a manifest too long to report', [jarFile({}, [], { baseGame: 'x'.repeat(66000) }), sourceZip()], {}, 'accept the JAR'],
  ['a data pack', [zip([{ name: 'META-INF/openggf-mod.yaml', data: manifest() }]), sourceZip()], {}, 'no Java code'],
])('returns %s with a fixed message', async (_, files, changes, message) => {
  const { env, send, mine, objects, request } = setup();
  await send(files, changes);
  await run('check', undefined, env);
  const item = await mine();
  expect(item.state).toBe('invalid');
  expect(item.feedback).toContain(message);
  await request('java/checks', validator, {});
  expect(objects.size).toBe(0);
});

it('accepts a standalone game and leaves a changed upload waiting', async () => {
  const { env, send, mine, objects } = setup();
  const own = { type: 'standalone', baseGame: null };
  const ref = await send([jarFile({}, [], own), sourceZip([], own)], { games: ['own'] });
  const key = 'java/' + ref + '/source.zip';
  const good = objects.get(key)!;
  objects.set(key, sourceZip([{ name: 'demo-mod/x', data: 'swapped' }]));
  await expect(run('check', undefined, env)).rejects.toThrow('incomplete');
  expect((await mine()).state).toBe('checking');
  objects.set(key, good);
  await run('check', undefined, env);
  expect((await mine()).state).toBe('review');
});

it('gives the reader process no secrets, other files or child processes', () => {
  const dir = scratch();
  vi.stubEnv('MOD_VALIDATOR_TOKEN', validator);
  writeFileSync(join(dir, 'mod.jar'), jarFile());
  expect(() => inspectFiles(dir)).toThrow('did not finish');
  writeFileSync(join(dir, 'source.zip'), sourceZip());
  expect(inspectFiles(dir)).toMatchObject({ identity: { id: 'demo-mod' } });
  const reader = readFileSync('scripts/mod-portal.mjs', 'utf8');
  expect(reader).toContain("['--permission',");
  expect(reader).toContain('env: {}');
  // The checker and exporter never start Java.
  for (const file of ['scripts/java-mods.mjs', ...readdirSync('scripts/java').map(f => 'scripts/java/' + f)])
    expect(readFileSync(file, 'utf8')).not.toMatch(/JAVA_HOME|bin\/java|ggfmod'|exec\(/);
  const probe = join(dir, 'probe.mjs');
  writeFileSync(probe, `import { readFileSync } from 'node:fs'; import { spawnSync } from 'node:child_process';
    for (const attempt of [() => readFileSync('/etc/hostname'), () => spawnSync('/bin/true')])
      try { attempt(); console.log('allowed'); } catch (e) { console.log(e.code); }`);
  const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + dir, probe], { env: {}, encoding: 'utf8' });
  expect(result.stdout).toBe('ERR_ACCESS_DENIED\nERR_ACCESS_DENIED\n');
});

it('never offers a Java mod to the installed data-pack checker or exporter', async () => {
  const { env, send, paths, mine, request, submit } = setup();
  await send([jarFile(), sourceZip()]);
  const dir = scratch();
  const ok = 'echo "Checked $(ls "$4" | wc -l | tr -d " ") submissions without signing"\n';
  writeFileSync(join(dir, 'ggfmod'), ok);
  await runPacks('check', dir, undefined, env);
  expect((await mine()).state).toBe('checking');
  expect(paths).toEqual(['checks']);
  const data = await submit(2, 3);
  await request('decide/' + data.ref, 12, data.approve);
  await run('check', undefined, env);
  const [review] = (await (await request('dashboard', 12)).json()).reviews;
  await request('java/decide/' + review.ref, 12, { decision: 'approved', sha256: review.files[0].sha256, sourceSha256: review.files[1].sha256,
    sourceRead: true, buildTested: true, rights: true, buildSha256: hash(pack()) });
  await runPacks('export', dir, join(dir, 'out'), env);
  expect(readdirSync(join(dir, 'out/input'))).toEqual([data.sha256 + '.jar']);
  expect(readdirSync(join(dir, 'out/listings'))).toEqual(['sky-music']);
  // Even a portal that offered one by mistake would be refused.
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/export') ? { refs: [review.ref], withdrawn: [] }
    : { ...review, state: 'approved', baseGame: 's2' }));
  await expect(runPacks('export', dir, join(dir, 'bad'), env)).rejects.toThrow('Candidate is unavailable');
});

it('exports with a full withdrawal history', async () => {
  const digest = 'a'.repeat(64);
  const withdrawn = Array.from({ length: 4096 }, () => ({ mod: 'm'.repeat(64), version: '2147483647.2147483647.2147483647', sha256: digest, buildSha256: digest }));
  vi.stubGlobal('fetch', async () => Response.json({ refs: [], withdrawn }));
  const dir = scratch();
  await run('export', join(dir, 'out'), { MOD_PORTAL_ORIGIN: origin, MOD_JAVA_EXPORT_TOKEN: javaExporter });
  expect(JSON.parse(readFileSync(join(dir, 'out/withdrawn.json'), 'utf8'))).toHaveLength(4096);
});

it('exports approved source for the build step only, whole or not at all', async () => {
  const { env, send, request, mine } = setup();
  const files = [jarFile(), sourceZip()];
  const ref = await send(files);
  await run('check', undefined, env);
  const [sha256, sourceSha256] = files.map(hash);
  const buildSha256 = hash(Buffer.from('built'));
  const dir = scratch();
  await run('export', join(dir, 'none'), env);
  expect(readdirSync(join(dir, 'none'))).toEqual(['withdrawn.json']);
  await request('java/decide/' + ref, 12, { decision: 'approved', sha256, sourceSha256, sourceRead: true, buildTested: true, rights: true, buildSha256 });
  await run('export', join(dir, 'out'), env);
  expect(readFileSync(join(dir, 'out/demo-mod/submitted.jar'))).toEqual(files[0]);
  expect(readFileSync(join(dir, 'out/demo-mod/source.zip'))).toEqual(files[1]);
  expect(JSON.parse(readFileSync(join(dir, 'out/demo-mod/submission.json'), 'utf8')))
    .toMatchObject({ ref, mod: 'demo-mod', games: ['s1', 's2'], submittedSha256: sha256, sourceSha256, testedBuildSha256: buildSha256 });
  await expect(run('export', join(dir, 'out'), env)).rejects.toThrow(/EEXIST/);
  await expect(run('export', join(dir, 'wrong'), { ...env, MOD_JAVA_EXPORT_TOKEN: exporter })).rejects.toThrow('403');
  const transport = globalThis.fetch;
  let lists = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/export') && ++lists === 2) await request('java/withdraw/' + ref, 12, { sha256, reason: 'Recalled' });
    return transport(url, init);
  });
  await expect(run('export', join(dir, 'stale'), env)).rejects.toThrow('changed during export');
  expect(readdirSync(dir).filter(n => n.startsWith('stale'))).toEqual([]);
  expect((await mine()).state).toBe('withdrawn');
});

it('pins the kit and refuses to build beside a token or signing key', () => {
  const dir = scratch();
  expect(() => unpackKit(Buffer.from('other'), join(dir, 'kit'))).toThrow('pin');
  expect(existsSync(join(dir, 'kit'))).toBe(false);
  for (const name of ['MOD_JAVA_EXPORT_TOKEN', 'CATALOGUE_SIGNING_KEY']) {
    vi.stubEnv(name, 'x');
    expect(() => build(dir, dir, 'a', 'b', 'c')).toThrow('without tokens');
    vi.unstubAllEnvs();
  }
  const pin = JSON.parse(readFileSync('scripts/java/kit.json', 'utf8'));
  expect(pin.url).toMatch(/^https:\/\/github\.com\/OpenGGF\/OpenGGF\/releases\/download\/v/);
  for (const name of ['sha256', 'engine.jar', 'sdk.jar']) expect(pin[name]).toMatch(/^[a-f0-9]{64}$/);
  mkdirSync(join(dir, 'jdk/conf'), { recursive: true });
  const args = sandbox(join(dir, 'jdk'), dir, [['read', '/a', '/src'], ['write', '/b', '/out']], ['true']);
  for (const flag of ['--unshare-all', '--clearenv', '--new-session', '--die-with-parent']) expect(args).toContain(flag);
  const sources = args.flatMap((a, i) => a === '--ro-bind' || a === '--bind' ? [args[i + 1]] : []);
  expect(sources.filter(s => !/^\/(usr\/)?lib(64)?$/.test(s)).sort()).toEqual(['/a', '/b', dir, join(dir, 'jdk')].sort());
  expect(args.filter(a => a === '--bind')).toHaveLength(1);
});

// Set both to run the real thing: a folder from `java-mod-build.mjs fetch` and a Java 25 JDK.
const { OPENGGF_TEST_KIT: kit, OPENGGF_TEST_JDK: jdk } = process.env;

it.skipIf(!kit || !jdk)('builds real source and runs none of a submission’s own build steps', () => {
  const dir = scratch();
  const marker = join(dir, 'ran');
  const source = sourceZip([
    { name: 'demo-mod/generate_resources.py', data: `open(${JSON.stringify(marker)}, 'w')` },
    { name: 'demo-mod/pom.xml', data: '<project/>' },
    { name: 'demo-mod/src/main/resources/META-INF/services/javax.annotation.processing.Processor', data: 'demo.Evil' },
    { name: 'demo-mod/src/main/resources/META-INF/services/com.sun.source.util.Plugin', data: 'demo.Evil' },
    { name: 'demo-mod/src/main/java/demo/Evil.java', data: `package demo; import java.nio.file.*; public class Evil { static {
      try { Files.writeString(Path.of(${JSON.stringify(marker)}), "ran"); } catch (Exception e) { throw new RuntimeException(e); } } }` },
  ]);
  writeFileSync(join(dir, 's.jar'), jarFile());
  writeFileSync(join(dir, 's.zip'), source);
  const report = build(kit!, jdk!, join(dir, 's.jar'), join(dir, 's.zip'), join(dir, 'out'));
  expect(existsSync(marker)).toBe(false);
  expect(report.steps[1]).toMatchObject({ name: 'compile', status: 0 });
  expect(report.notRun).toEqual(['demo-mod/generate_resources.py', 'demo-mod/pom.xml']);
  // DemoMod isn't a real entrypoint, so the kit refuses it. No JAR is left behind.
  expect(report).toMatchObject({ result: 'failed', problem: 'Failed at: supported API' });
  expect(existsSync(join(dir, 'out/built.jar'))).toBe(false);
  expect(JSON.parse(readFileSync(join(dir, 'out/build-report.json'), 'utf8')).note).toContain('does not say the mod is safe');
});

it.skipIf(!kit || !jdk)('builds from the source whatever state the submitted JAR is in', () => {
  const dir = scratch();
  const changes = { entrypoint: 'demo.RealMod', engineApiRange: '">=0.8.0 <0.9.0"' };
  const code = `package demo;
    public final class RealMod implements com.openggf.mods.code.GgfMod { public void register(com.openggf.mods.code.ModContext context) {} }`;
  writeFileSync(join(dir, 's.zip'), sourceZip([{ name: 'demo-mod/src/main/java/demo/RealMod.java', data: code }], changes));
  writeFileSync(join(dir, 'RealMod.java'), code);
  expect(spawnSync(join(jdk!, 'bin/javac'), ['-g:none', '-proc:none', '-cp', join(kit!, 'engine.jar'), '-d', dir, join(dir, 'RealMod.java')]).status).toBe(0);
  writeFileSync(join(dir, 'cut.jar'), 'unfinished download\n');
  const cut = build(kit!, jdk!, join(dir, 'cut.jar'), join(dir, 's.zip'), join(dir, 'cut'));
  expect(cut).toMatchObject({ result: 'built', comparedWithSubmitted: { unreadable: 'No ZIP directory' }, fromSubmittedJar: [] });
  const none = build(kit!, jdk!, '-', join(dir, 's.zip'), join(dir, 'none'));
  expect(none).toMatchObject({ result: 'built', submittedSha256: null, builtSha256: cut.builtSha256 });
  expect(none).not.toHaveProperty('comparedWithSubmitted');
  // Files a creator's own script made are only in their JAR. Code never comes from there.
  const converted = [{ name: 'art/hero.ggfs', data: 'converted' }, { name: 'demo/Extra.class', data: classFile({ name: 'demo/Extra' }) },
    { name: 'META-INF/services/x', data: 'demo.Extra' }, { name: 'lib/x.so', data: 'x' }];
  writeFileSync(join(dir, 'art.jar'), jarFile({}, converted, changes));
  const art = build(kit!, jdk!, join(dir, 'art.jar'), join(dir, 's.zip'), join(dir, 'art'));
  expect(art.fromSubmittedJar).toEqual([{ name: 'art/hero.ggfs', size: 9, sha256: hash(Buffer.from('converted')) }]);
  expect(readArchive(readFileSync(join(dir, 'art/built.jar')), 'jar').files.map((f: { name: string }) => f.name)).toEqual(
    expect.not.arrayContaining(['demo/Extra.class', 'lib/x.so', 'META-INF/services/x']));
  writeFileSync(join(dir, 'old.jar'), jarFile({}, converted, { ...changes, version: '0.9.0' }));
  expect(build(kit!, jdk!, join(dir, 'old.jar'), join(dir, 's.zip'), join(dir, 'old'))).toMatchObject({ result: 'built', fromSubmittedJar: [], builtSha256: cut.builtSha256 });
  writeFileSync(join(dir, 's.jar'), jarFile({}, [{ name: 'demo/RealMod.class', data: readFileSync(join(dir, 'demo/RealMod.class')) }], changes));
  const whole = build(kit!, jdk!, join(dir, 's.jar'), join(dir, 's.zip'), join(dir, 'whole'));
  expect(whole).toMatchObject({ result: 'built', builtSha256: cut.builtSha256, comparedWithSubmitted: { sameFile: false } });
  expect(hash(readFileSync(join(dir, 'whole/built.jar')))).toBe(whole.builtSha256);
});

it.skipIf(!kit || !jdk)('keeps the build sandbox away from the network, home, environment and host files', async () => {
  const dir = scratch();
  const server = createServer(socket => socket.end()).listen(0, '127.0.0.1');
  onTestFinished(() => { server.close(); });
  await new Promise(done => server.once('listening', done));
  const { port } = server.address() as { port: number };
  writeFileSync(join(dir, 'secret'), 'secret');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/Probe.java'), `import java.io.*; import java.net.*; import java.nio.file.*;
    public class Probe { interface Try { void run() throws Exception; }
      static void attempt(String name, Try t) { try { t.run(); System.out.println(name + " ALLOWED"); } catch (Exception e) { System.out.println(name + " refused"); } }
      public static void main(String[] a) {
        attempt("loopback", () -> new Socket("127.0.0.1", ${port}).close());
        attempt("outside", () -> new Socket("1.1.1.1", 443).close());
        attempt("home", () -> Files.list(Path.of("/home")).close());
        attempt("run", () -> Files.list(Path.of("/run")).close());
        attempt("passwd", () -> Files.readString(Path.of("/etc/passwd")));
        attempt("secret", () -> Files.readString(Path.of(${JSON.stringify(join(dir, 'secret'))})));
        attempt("source", () -> Files.writeString(Path.of("/src/x"), "x"));
        attempt("jdk", () -> Files.writeString(Path.of("/jdk/x"), "x"));
        attempt("kit", () -> Files.writeString(Path.of("/kit/x"), "x"));
        attempt("root", () -> Files.writeString(Path.of("/x"), "x"));
        attempt("shell", () -> new ProcessBuilder("/bin/sh", "-c", "true").start());
        System.out.println("env " + new java.util.TreeSet<>(System.getenv().keySet()) + " pid " + ProcessHandle.current().pid());
      } }`);
  const result = spawnSync('prlimit', sandbox(jdk!, kit!, [['read', join(dir, 'src'), '/src']], ['/jdk/bin/java', '/src/Probe.java']),
    { env: { PATH: '/usr/bin:/bin', MOD_VALIDATOR_TOKEN: validator }, encoding: 'utf8', timeout: 60000 });
  expect(result.stderr).toBe('');
  expect(result.stdout).not.toContain('ALLOWED');
  expect(result.stdout.match(/refused/g)).toHaveLength(11);
  expect(result.stdout).toMatch(/env \[HOME, LANG, PWD, TZ\] pid \d\b/);
});

it.skipIf(!kit || !jdk)('repairs a real pack in the sandbox and converts its pictures', () => {
  const dir = scratch();
  const [main, child, list, upload] = ['scripts/java/repair-child.mjs', 'child.mjs', 'listing.json', 'pack.jar'].map((name, i) => i ? join(dir, name) : name);
  const bundle = spawnSync(process.execPath, ['node_modules/rolldown/bin/cli.mjs', main, '-p', 'node', '-f', 'esm', '--transform.define', '__SONIC_CD_OUT__:true', '-o', child]);
  expect(bundle.status).toBe(0);
  writeFileSync(list, JSON.stringify({ ref: 'x', mod: 'demo-mod', version: '1.0.0', kind: 'RESKIN', baseGame: 's2', authors: ['Ada & Co'], notes: 'New' }));
  // The creator kit's own starter sprite.
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAADAAAAAICAYAAAC/K3xHAAAAOUlEQVR42mNgGA7gPw4wVOQZUDhYxAa7PAOGj3AYgMtQXKFGilno4rj0YJMfHjEwLJLQkM3EQxkAAGtkAhsqvZ9qAAAAAElFTkSuQmCC', 'base64');
  const sheet = `formatVersion: 1
paletteLine: 0
palette: ["#000000", "#240000", "#490000", "#6D0000", "#920000", "#B60000", "#FFFFFF", "#DBDBDB", "#929292", "#494949", "#B69249", "#6D4924", "#FF0000", "#DB0000", "#FFB600", "#FFDB00"]
frames:
  - delay: 2
    pieces:
      - { sourceX: 0, sourceY: 0, widthPixels: 8, heightPixels: 8, xOffset: -4, yOffset: -4, hFlip: false, vFlip: false, paletteIndex: 0, priority: false }
`;
  const pack = zip([{ name: 'META-INF/openggf-mod.yaml', data: manifest({ entrypoint: null, baseGame: 's2', version: '1.0', artOverrides: '{signpost: art/hero.ggfs}' }) },
    { name: 'src/main/mod/hero.png', data: picture }, { name: 'src/main/mod/hero-sheet.yaml', data: sheet },
    { name: 'src/main/mod/draft.png', data: picture }, { name: 'src/main/mod/draft-sheet.yaml', data: 'not: finished' }]);
  writeFileSync(upload, pack);
  const result = repairFolder(kit!, jdk!, child, list, upload, join(dir, 'out'));
  expect(result).toMatchObject({ replaces: hash(pack), stuck: [], convert: true, changes: ['Set version to 1.0.0', 'Set the display name to Ada & Co', 'Converted the pictures with the creator kit'] });
  const fixed = readFileSync(join(dir, 'out/fixed.zip'));
  expect(result.file).toEqual({ size: fixed.length, sha256: hash(fixed) });
  expect(readArchive(fixed, 'jar').files.map((f: { name: string }) => f.name).sort()).toEqual(['META-INF/openggf-mod.yaml', 'art/hero.ggfs']);
  expect(hash(readFileSync(upload))).toBe(hash(pack));
  // A picture the manifest names and nobody sent goes to a person.
  writeFileSync(upload, zip([{ name: 'META-INF/openggf-mod.yaml', data: manifest({ entrypoint: null, baseGame: 's2', version: '1.0', artOverrides: '{signpost: art/lost.ggfs}' }) },
    { name: 'src/main/mod/hero.png', data: picture }, { name: 'src/main/mod/hero-sheet.yaml', data: sheet }]));
  const gap = repairFolder(kit!, jdk!, child, list, upload, join(dir, 'gap'));
  expect(gap.stuck).toEqual(['A picture is missing: art/lost.ggfs']);
  expect(gap).not.toHaveProperty('file');
});
