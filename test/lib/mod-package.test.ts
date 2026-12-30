import { expect, it } from 'vitest';
import { findMods, Problem, type Input, type Mod } from '../../src/lib/mod-package';
import { likely, parseManifest } from '../../src/lib/mod-manifest';
import { javaProblem } from '../../src/lib/java-submission';
import { makeZip, openZip } from '../../src/lib/zip';
import { readArchive } from '../../scripts/java/archive.mjs';
import { inspect, matchesListing } from '../../scripts/java/inspect.mjs';
import { classFile, jarFile, manifest, zip, type Entry } from '../portal/java-fixtures';

const yaml = 'META-INF/openggf-mod.yaml';
const file = (name: string, data: Buffer | string, type = '') => ({ path: name, file: new File([new Uint8Array(Buffer.from(data))], name.split('/').pop()!, { type }) });
const project = (root = 'demo-mod/', changes = {}): Entry[] => [
  { name: root + 'src/main/resources/' + yaml, data: manifest(changes) },
  { name: root + 'src/main/java/demo/DemoMod.java', data: 'package demo; public class DemoMod {}' }];
const jar = file('demo-mod.jar', jarFile());
const wrapper: Entry[] = [
  { name: 'demo-mod/gradlew', data: '#!/bin/sh' }, { name: 'demo-mod/build.gradle.kts', data: 'plugins {}' },
  { name: 'demo-mod/gradle/wrapper/gradle-wrapper.jar', data: zip([{ name: 'org/Gradle.class', data: classFile() }]) },
  { name: 'demo-mod/build/classes/java/main/demo/DemoMod.class', data: classFile() },
  { name: 'demo-mod/build/resources/main/' + yaml, data: manifest() },
  { name: 'demo-mod/.git/config', data: 'secret' }, { name: 'demo-mod/.gradle/x.lock', data: 'x' },
  { name: 'demo-mod/src/test/java/demo/DemoTest.java', data: 'package demo; class DemoTest {}' }];

async function only(...inputs: Input[]) {
  const { mods } = await findMods(inputs);
  expect(mods).toHaveLength(1);
  return mods[0].build();
}
const paths = async (blob: Blob) => (await openZip(blob)).map(item => item.path);
const bytes = async (blob: Blob) => Buffer.from(await blob.arrayBuffer());
/** The real checker's opinion, not ours. */
async function accepted(mod: Mod) {
  expect(mod.manifest.problems).toEqual([]);
  const { identity } = inspect(await bytes(mod.jar!), await bytes(mod.source!));
  expect(matchesListing({ mod: mod.manifest.id, version: mod.manifest.version, games: mod.games }, identity)).toBe(true);
}

const backslashes = (entries: Entry[]) => entries.map(entry => ({ ...entry, name: entry.name.replaceAll('/', '\\') }));
const folder = [...project('demo/'), ...wrapper].map(entry => file(entry.name.replace(/^demo(-mod)?\//, 'demo/'), Buffer.from(entry.data!)));
it.each<[string, Input[]]>([
  ['a plain project', [file('a.zip', zip(project())), jar]],
  ['a whole Gradle project with its wrapper and build folder', [file('a.zip', zip([...project(), ...wrapper])), jar]],
  ['a project with its JAR still inside', [file('a.zip', zip([...project(), ...wrapper, { name: 'demo-mod/build/libs/demo-mod-1.0.0.jar', data: jarFile() }]))]],
  ['a Windows zip with backslashes', [file('a.zip', zip(backslashes(project()))), jar]],
  ['a macOS zip', [file('a.zip', zip([...project(), { name: '__MACOSX/demo-mod/src/main/resources/META-INF/._openggf-mod.yaml', data: 'x' },
    { name: 'demo-mod/.DS_Store', data: 'x' }, { name: 'demo-mod/src/main/resources/.DS_Store', data: 'x' }])), jar]],
  ['extra folders around the project', [file('a.zip', zip(project('download/New folder/demo-mod-main/'))), jar]],
  ['only the src folder', [file('src.zip', zip(project(''))), jar]],
  ['a folder', [...folder, jar]],
  ['the JAR and project zipped together', [file('all.zip', zip([{ name: 'demo-mod.jar', data: jarFile() }, { name: 'source.zip', data: zip(project()) }]))]],
  ['a project of several modules', [file('a.zip', zip([...project('demo-mod/app/'),
    { name: 'demo-mod/core/src/main/java/demo/core/Core.java', data: 'package demo.core; public class Core {}' }])), jar]],
  ['source in an unusual layout', [file('a.zip', zip([{ name: 'mod/code/DemoMod.java', data: 'package demo; public class DemoMod {}' },
    { name: 'mod/data/' + yaml, data: manifest() }])), jar]],
  ['a lesson inside the project', [file('a.zip', zip([...project(), ...project('demo-mod/lessons/one/', { id: 'lesson-one' })])), jar]],
  ['a git note on the zip', [file('a.zip', zip(project(), { comment: 'a'.repeat(40) })), jar]],
])('gets %s through the real checker', async (_, inputs) => {
  const mod = await only(...inputs);
  await accepted(mod);
  const kept = await paths(mod.source!);
  expect(kept).toContain('src/main/resources/' + yaml);
  expect(kept).toContain('src/main/java/demo/DemoMod.java');
  expect(kept.filter(path => /(^|\/)(\.|build\/|gradle\/|__MACOSX)|\.(class|jar)$|Test\.java$/.test(path))).toEqual([]);
  expect(mod.leftOut).toEqual([]);
  expect(mod.needsSource).toBe(false);
});

it('keeps code from every module', async () => {
  const mod = await only(file('a.zip', zip([...project('m/app/'), { name: 'm/settings.gradle', data: 'include "app", "core"' },
    { name: 'm/core/src/main/java/demo/core/Core.java', data: 'package demo.core; class Core {}' },
    { name: 'm/core/src/main/resources/art/a.png', data: 'x' }])), jar);
  await accepted(mod);
  expect(await paths(mod.source!)).toEqual(['src/main/java/demo/DemoMod.java', 'src/main/java/demo/core/Core.java',
    'src/main/resources/META-INF/openggf-mod.yaml', 'src/main/resources/art/a.png']);
});

it('asks for the missing half of a Java mod and never guesses', async () => {
  const built = await only(jar);
  expect(built).toMatchObject({ kind: 'JAVA', needsSource: true, games: ['s1', 's2', 's3k', 'scd'].filter(g => g !== 'scd' || __SONIC_CD_OUT__) });
  const source = await only(file('a.zip', zip(project())));
  expect(source.jar).toBeUndefined();
  expect(source.needsSource).toBe(false);
  const stale = await only(file('a.zip', zip(project('', { version: '1.1.0' }))), jar);
  expect(stale.jar).toBeUndefined();
  expect(stale.jarDiffers).toBe('version is “1.0.0” in demo-mod.jar and “1.1.0” in your project.');
});

it('offers a choice between two mods in one zip', async () => {
  const { mods } = await findMods([file('mods.zip', zip([...project('one/', { id: 'one', name: 'One' }), ...project('two/', { id: 'two', name: 'Two' })]))]);
  expect(mods.map(mod => [mod.name, mod.where])).toEqual([['One', 'mods.zip › one'], ['Two', 'mods.zip › two']]);
  expect((await mods[1].build()).manifest.id).toBe('two');
});

const pack = { entrypoint: null, baseGame: 's2', artOverrides: '\n  s2/art/sonic: art/sonic.png' };
it('builds a data pack from its folder and leaves out what it doesn’t use', async () => {
  const entries = [{ name: 'src/main/resources/' + yaml, data: manifest(pack) }, { name: 'src/main/resources/art/sonic.png', data: 'png' },
    { name: 'src/main/resources/art/sonic.psd', data: 'psd' }, { name: 'README.txt', data: 'hi' }];
  const mod = await only(file('a.zip', zip(entries)));
  expect(mod).toMatchObject({ kind: 'RESKIN', games: ['s2'], needsSource: false, leftOut: ['sonic.psd, because the pack doesn’t use it'] });
  expect(await paths(mod.jar!)).toEqual([yaml, 'art/sonic.png']);
  expect(readArchive(await bytes(mod.jar!), 'jar').files.map(f => f.read().data.toString()).at(-1)).toBe('png');
});

it('sends a clean data pack exactly as it was built', async () => {
  const built = zip([{ name: yaml, data: manifest(pack) }, { name: 'art/sonic.png', data: 'png' }]);
  const mod = await only(file('pack.jar', built));
  expect(await bytes(mod.jar!)).toEqual(built);
});

it('names the picture a pack is missing', async () => {
  const mod = await only(file('pack.jar', zip([{ name: yaml, data: manifest(pack) }])));
  expect(mod.manifest.problems).toEqual([expect.stringMatching(/^art\/sonic\.png isn’t in there/)]);
});

it('never sends a ROM', async () => {
  const rom = Buffer.alloc(200 * 1024);
  rom.write('SEGA MEGA DRIVE', 0x100);
  const mod = await only(file('a.zip', zip([...project(), { name: 'demo-mod/src/main/resources/data.bin', data: rom, stored: true },
    { name: 'demo-mod/src/main/resources/s2.gen', data: 'x' }])), jar);
  await accepted(mod);
  expect((await paths(mod.source!)).filter(path => /data|gen/.test(path))).toEqual([]);
  expect(mod.leftOut).toEqual(['data.bin, because it’s a game file', 's2.gen, because it’s a game file']);
});

const refused = async (...inputs: Input[]) => {
  const error = await findMods(inputs).then(({ mods }) => mods[0].build()).then(() => undefined, (e: Error) => e);
  expect(error).toBeInstanceOf(Problem);
  return error!.message;
};
it('says exactly why a file can’t be a mod', async () => {
  expect(await refused(file('a.zip', zip([{ name: 'notes.txt', data: 'x' }])))).toMatch(/^We couldn’t find an OpenGGF mod in there/);
  expect(await refused(file('a.zip', zip([{ name: 'a/A.java', data: 'class A {}' }])))).toMatch(/no META-INF\/openggf-mod\.yaml file/);
  expect(await refused(file('a.rar', 'Rar!'))).toMatch(/^We can’t open a\.rar\. Choose the folder itself/);
  expect(await refused(file('a.zip', 'nope'))).toMatch(/^a\.zip is damaged/);
  expect(await refused(file('a.zip', zip(project()).subarray(0, 300)))).toMatch(/damaged/);
  expect(await refused(file('a.zip', zip(project().map(e => ({ ...e, flags: 1 })))))).toMatch(/password/);
  expect(await refused(file('a.zip', zip([{ name: 'src/main/resources/' + yaml, data: manifest() }, { name: 'src/main/kotlin/A.kt', data: 'x' }])))).toMatch(/Kotlin/);
});

it('ignores links and paths that climb out of the zip', async () => {
  const mod = await only(file('a.zip', zip([...project(), { name: '../../.bashrc', data: 'x' }, { name: 'demo-mod/src/main/resources/link', data: '/etc/passwd', mode: 0o120777 }])), jar);
  await accepted(mod);
  expect(await paths(mod.source!)).toHaveLength(2);
});

it('makes a listing the server accepts', async () => {
  const { manifest: m, games } = await only(file('a.zip', zip(project())), jar);
  const asset = (n: number) => ({ size: 100, sha256: String(n).repeat(64) });
  expect(javaProblem({ mod: m.id!, version: m.version!, games, notes: m.description!, licence: 'MIT', provenance: 'Me', repository: null, files: [asset(1), asset(2)] })).toBeUndefined();
});

it('writes zips the strict reader takes, with any file name', async () => {
  const files = new Map([['é/日本.txt', new Uint8Array([1, 2])], ['empty', new Uint8Array()], ['big.txt', new Uint8Array(100_000)]]);
  const made = await bytes(await makeZip(files));
  expect(made).toEqual(await bytes(await makeZip(new Map([...files].reverse()))));
  expect(readArchive(made, 'source').files.map(f => [f.name, f.size])).toEqual([['big.txt', 100_000], ['empty', 0], ['é/日本.txt', 2]]);
});

it('works out a listing from a manifest we still have to fix', () => {
  const read = (changes: Record<string, string | null>) => likely(parseManifest(new TextEncoder().encode(manifest(changes)), true), true);
  expect(read({ id: 'My Mod!', version: '1.2', baseGame: 'Sonic 3 & Knuckles' })).toEqual({ mod: 'my-mod', version: '1.2.0', game: 's3k' });
  expect(read({ id: null, name: 'Café Zone', version: 'v2 beta', baseGame: 'sonic2' })).toEqual({ mod: 'cafe-zone', version: '2.0.0', game: 's2' });
  expect(read({ version: null, baseGame: 'mania' })).toEqual({ mod: 'demo-mod', version: '1.0.0', game: undefined });
  expect(read({ type: 'standalone' }).game).toBe('own');
});

it('takes code with no manifest and art that still needs converting when we do the packaging', async () => {
  const code = [{ name: 'mansion/README.md', data: 'x' },
    { name: 'mansion/src/main/java/mansion/Mansion.java', data: 'package mansion;\nimport com.openggf.mods.code.GgfMod;\nclass Mansion {}' }];
  const inputs = [file('mansion.zip', zip(code))];
  expect(await refused(...inputs)).toMatch(/no META-INF/);
  const { mods } = await findMods(inputs, true);
  const mod = await mods[0].build();
  expect(mod).toMatchObject({ kind: 'JAVA', games: [], needsSource: false });
  expect(await paths(mod.source!)).toEqual(['README.md', 'src/main/java/mansion/Mansion.java']);
  // Any other Java project is still not a mod.
  await expect(findMods([file('a.zip', zip([{ name: 'src/main/java/A.java', data: 'class A {}' }]))], true)).rejects.toThrow(Problem);
  const art = await (await findMods([file('a.zip', zip([{ name: 'src/main/resources/' + yaml, data: manifest(pack) },
    { name: 'src/main/mod/sample.png', data: 'png' }]))], true)).mods[0].build();
  expect(await paths(art.jar!)).toEqual([yaml, 'src/main/mod/sample.png']);
});
