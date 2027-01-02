import { expect, it } from 'vitest';
import { repair, type Fixes, type Row } from '../../src/lib/mod-repair';
import { openZip } from '../../src/lib/zip';
import { validText } from '../../src/lib/mod-submission';
import { inspectSource, matchesListing } from '../../scripts/java/inspect.mjs';
import { readAuthors } from '../../scripts/java/manifest.mjs';
import { load } from 'js-yaml';
import { classFile, jarFile, manifest, sourceZip, zip, type Entry } from '../portal/java-fixtures';

const yaml = 'META-INF/openggf-mod.yaml';
const api = '>=0.8.0 <0.9.0';
const main = 'package demo;\nimport com.openggf.mods.code.GgfMod;\npublic final class DemoMod implements GgfMod { }\n';
const project = (changes = {}, extra: Entry[] = [], root = '') => zip([{ name: root + 'src/main/resources/' + yaml, data: manifest(changes) },
  { name: root + 'src/main/java/demo/DemoMod.java', data: main }, ...extra]);
const java: Row = { mod: 'demo-mod', version: '1.0.0', notes: 'First version', kind: 'JAVA', games: ['s1', 's2', 's3k'] };
const music = { entrypoint: null, baseGame: 's2', audioOverrides: '{129: theme}' };
const track = { name: 'audio/audio-manifest.yaml', data: 'tracks:\n  - id: theme\n    assetPath: audio/theme.wav\nsfx: []\n' };
const pack: Row = { ...java, kind: 'MUSIC', games: undefined, baseGame: 's2' };
const sound = { name: 'audio/theme.wav', data: 'RIFF' };

async function fix(bytes: Buffer, row = java, fixes?: Fixes) {
  const result = await repair(new Blob([new Uint8Array(bytes)]), row, api, fixes);
  const files = new Map<string, string>();
  if (result.file) for (const item of await openZip(result.file)) files.set(item.path, Buffer.from(await item.bytes()).toString());
  expect(result.changes.every(each => validText(each, 200) && !/[\r\n]/.test(each))).toBe(true);
  if (result.file) expect(validText(result.diff, 128 * 1024)).toBe(true);
  return { ...result, files, text: files.get(yaml) ?? files.get('src/main/resources/' + yaml) };
}

it.each<[string, Buffer, Partial<Row>, object, RegExp]>([
  ['a short version', project({ version: '1.0' }), {}, {}, /^version: 1\.0\.0$/m],
  ['an ID the game refuses', project({ id: 'Demo_Mod' }), {}, {}, /^id: demo-mod$/m],
  ['a version that is already out', project(), { version: '1.0.1' }, {}, /^version: 1\.0\.1$/m],
  ['a form that names another version', project({ version: '1.2.0' }), {}, { version: '1.2.0' }, /^version: 1\.2\.0$/m],
  ['a form that names another ID', project({}, [{ name: 'README.md', data: 'x' }, { name: 'gradlew', data: 'x' }]), { mod: 'my-demo' }, { mod: 'demo-mod' }, /^id: demo-mod$/m],
  ['a form that names other games', project({ baseGame: 's2', version: '1.0' }), {}, { games: ['s2'] }, /^baseGame: s2$/m],
  ['a game written out', project({ baseGame: 'Sonic 2' }), { games: ['s2'] }, {}, /^baseGame: s2$/m],
  ['no main class', project({ entrypoint: null }), {}, {}, /^entrypoint: demo\.DemoMod$/m],
  ['a main class that was renamed', project({ entrypoint: 'demo.OldName' }), {}, {}, /^entrypoint: demo\.DemoMod$/m],
  ['no authors, description or API range', project({ authors: null, description: null, engineApiRange: null }), { authors: ['Ada'] }, {},
    /^description: First version\nauthors: \['Ada'\]$/m],
  ['one author as plain text', project({ authors: 'Ada' }), {}, {}, /^authors: \['Ada'\]$/m],
  ['a missing list the game needs', project({ dependencies: null, artOverrides: '' }), {}, {}, /^artOverrides: \{\}\ndependencies: \[\]$/m],
  ['a setting the game doesn’t know', project({ homepage: '\n  - x' }), {}, {}, /^artOverrides: \{\}\n$/m],
  ['a misspelt setting', project({ version: null, verison: '1.0.0' }), {}, {}, /^version: 1\.0\.0$/m],
  ['no space after a colon', zip([{ name: 'src/main/resources/' + yaml, data: manifest().replace('version: ', 'version:') }, { name: 'src/main/java/demo/DemoMod.java', data: main }]), {}, {}, /^version: 1\.0\.0$/m],
  ['a missing quote mark', project({ name: '"Demo Mod' }), {}, {}, /^name: Demo Mod$/m],
  ['a colon in the name', project({ name: 'Demo: the mod' }), {}, {}, /^name: 'Demo: the mod'$/m],
  ['a name on two lines', project({ name: '>-\n  Demo\n  Mod' }), {}, {}, /^name: Demo Mod$/m],
  ['no manifest at all', zip([{ name: 'x/src/main/java/demo/DemoMod.java', data: main }]), { authors: ['Ada'] }, {}, /^formatVersion: 1\nid: demo-mod\nversion: 1\.0\.0\ntype: patch\nbaseGame: any\n/],
])('fixes %s in a Java project', async (_, bytes, row, listing, text) => {
  const listed = { ...java, ...row };
  const result = await fix(bytes, listed);
  expect(result).toMatchObject({ stuck: [], listing });
  expect(result.text).toMatch(text);
  expect(result.files.get('src/main/java/demo/DemoMod.java')).toBe(main);
  const { identity } = inspectSource(null, Buffer.from(await result.file!.arrayBuffer()));
  expect(matchesListing({ ...listed, ...result.listing }, identity)).toBe(true);
});

it('leaves out clutter, moves folders and says exactly what it did', async () => {
  const result = await fix(sourceZip([{ name: 'demo-mod/gradle/wrapper/gradle-wrapper.jar', data: jarFile() }, { name: 'demo-mod/build/classes/A.class', data: classFile() },
    { name: 'demo-mod/README.md', data: 'Hi' }]));
  expect([...result.files.keys()].sort()).toEqual(['README.md', 'src/main/java/demo/DemoMod.java', 'src/main/resources/' + yaml]);
  expect(result.changes).toEqual(['Took the mod out of the folder demo-mod', 'Left out files the mod doesn’t use: gradle-wrapper.jar, A.class']);
  expect(result.diff).toBe('Left out:\n  demo-mod/gradle/wrapper/gradle-wrapper.jar\n  demo-mod/build/classes/A.class\nEvery other file is exactly as they sent it.');
});

it('shows only the manifest lines that changed', async () => {
  const { diff, text } = await fix(project({ version: '1.0', name: 'Demo # keep' }));
  expect(diff).toBe('--- openggf-mod.yaml as sent\n+++ openggf-mod.yaml\n-version: 1.0\n+version: 1.0.0\nEvery other file is exactly as they sent it.');
  expect(text).toContain('name: Demo # keep');
});

it('fixes a data pack, down to the folder and capitals of a file it names', async () => {
  const bytes = zip([{ name: 'My pack/' + yaml, data: manifest({ ...music, version: 'v2', dependencies: null }) },
    { ...track, name: 'My pack/' + track.name }, { name: 'My pack/Theme.WAV', data: 'RIFF' }, { name: 'My pack/notes.psd', data: 'x' }]);
  const result = await fix(bytes, { ...pack, version: '2.0.0', kind: 'RESKIN', baseGame: 's1' });
  expect([...result.files.keys()].sort()).toEqual([yaml, 'audio/audio-manifest.yaml', 'audio/theme.wav']);
  expect(result).toMatchObject({ stuck: [], listing: { kind: 'MUSIC', baseGame: 's2' }, convert: false });
  expect(result.text).toMatch(/^version: 2\.0\.0$/m);
  expect(result.diff).toContain('My pack/Theme.WAV → audio/theme.wav');
});

it('reads a pack whose manifest needs mending before anything can be found', async () => {
  const result = await fix(zip([{ name: yaml, data: manifest({ ...music, name: '"Sky' }) }, track, sound]), pack);
  expect(result).toMatchObject({ stuck: [], listing: {}, changes: [expect.any(String)] });
  expect(result.files.get('audio/theme.wav')).toBe('RIFF');
});

it('takes the one pack out of a zip', async () => {
  const inner = zip([{ name: yaml, data: manifest(music) }, track, sound]);
  expect((await fix(zip([{ name: 'readme.txt', data: 'x' }, { name: 'sky.jar', data: inner }]), pack)).changes[0]).toBe('Took the mod out of sky.jar');
});

it('keeps pictures the kit still has to convert', async () => {
  const bytes = zip([{ name: yaml, data: manifest({ entrypoint: null, baseGame: 's2', artOverrides: '{ring: art/sample.ggfs}' }) },
    { name: 'src/main/mod/sample.png', data: 'png' }, { name: 'src/main/mod/sample-sheet.yaml', data: 'x' }]);
  expect(await fix(bytes, { ...pack, kind: 'RESKIN' })).toMatchObject({ convert: true, stuck: [], changes: ['Converted the pictures with the creator kit'] });
});

it.each<[string, Buffer, Row, RegExp]>([
  ['an ID the code uses', project({}, [{ name: 'src/main/java/demo/B.java', data: 'package demo; class B { String s = "demo-mod:ring"; }' }]), { ...java, mod: 'demo-mod-ada' }, /code uses the ID/],
  ['two mods', zip([...['a/', 'b/'].flatMap(root => [{ name: root + 'src/main/resources/' + yaml, data: manifest({ id: root[0] + '-mod' }) },
    { name: root + 'src/main/java/demo/DemoMod.java', data: main }])]), java, /2 mods/],
  ['two main classes', project({ entrypoint: null }, [{ name: 'src/main/java/demo/B.java', data: main.replace('DemoMod', 'B') }]), java, /entrypoint/],
  ['a packed file the code uses', project({}, [{ name: 'src/main/resources/levels.zip', data: jarFile() },
    { name: 'src/main/java/demo/B.java', data: 'package demo; class B { String s = "levels.zip"; }' }]), java, /packed file/],
  ['a missing picture', zip([{ name: yaml, data: manifest({ entrypoint: null, baseGame: 's2', artOverrides: '{ring: art/ring.ggfs}' }) }]), pack, /art\/ring\.ggfs/],
  ['music and art in one pack', zip([{ name: yaml, data: manifest({ ...music, artOverrides: '{ring: art/a.ggfs}' }) }, track, sound, { name: 'art/a.ggfs', data: 'x' }]), pack, /two packs/],
  ['a mod with nothing wrong', project(), java, /nothing to fix/],
  ['a manifest nobody could read', project({ audioOverrides: '{1: [' }), java, /can’t read this line/],
])('leaves %s to a person', async (_, bytes, row, why) => {
  const { file, stuck } = await fix(bytes, row);
  expect(file).toBeUndefined();
  expect(stuck.join()).toMatch(why);
});

it('takes a few fixed corrections from the desk and nothing else', async () => {
  const bytes = project({ entrypoint: null }, [{ name: 'src/main/java/demo/B.java', data: main.replace('DemoMod', 'B') }, { name: 'src/main/resources/x.txt', data: 'x' }]);
  const result = await fix(bytes, java, { set: { entrypoint: 'demo.B' }, authors: ['O\'Neil'], leaveOut: ['src/main/resources/x.txt'] });
  expect(result.text).toMatch(/^authors: \['O''Neil'\]\n[\s\S]*^entrypoint: demo\.B$/m);
  expect(result.files.has('src/main/resources/x.txt')).toBe(false);
  expect((await fix(bytes, java, { set: { entrypoint: 'demo.B' }, leaveOut: ['src/main/java/demo/B.java'] })).stuck[0]).toMatch(/can’t leave out/);
});

const team = ['Ada O’Neil', "Bob's Mods", 'Smith, Jr.', '空飛ぶ狐', '@everyone', '<b>x</b>', '[y]: #1', 'null', '42', '"quoted" \\n'];
it('puts the names they typed in the mod, exactly, and changes nothing else', async () => {
  for (const authors of [['Ada'], team]) for (const said of ["['Mod Author']", 'Ada', '\n  - Somebody\n  - "Else"', '["A\\u0064a"]', null]) for (const row of [java, pack]) {
    const bytes = row === java ? project({ authors: said }) : zip([{ name: yaml, data: manifest({ ...music, authors: said }) }, track, sound]);
    const { text, stuck, changes } = await fix(bytes, { ...row, authors }, { authors: ['Desk'] });
    expect(stuck).toEqual([]);
    expect(changes).toEqual(['Set the display name to ' + authors.join(', ').slice(0, 150)]);
    // Both the game's kind of reader and the checker's see the same names.
    expect((load(text!) as { authors: string[] }).authors).toEqual(authors);
    expect(readAuthors(Buffer.from(text!))).toEqual(authors);
    expect(text!.replace(/^authors: .*\n/m, '')).toBe(manifest({ ...(row === pack && music), authors: null }));
  }
});

it('leaves names alone when they match, and never makes one up', async () => {
  expect((await fix(project({ authors: '[Ada, "Bob"]' }), { ...java, authors: ['Ada', 'Bob'] })).stuck).toEqual(['We found nothing to fix.']);
  for (const authors of [null, '[]', '']) {
    const { stuck, text } = await fix(project({ authors, version: '1.0' }));
    expect([stuck, text]).toEqual([['Nobody has said which name players should see. Ask them, then put it in “authors”.'], undefined]);
  }
  expect((await fix(project({ authors: null }), java, { authors: ['Ada'] })).text).toContain("authors: ['Ada']\n");
});

it.each<[string, string[] | null]>([
  ['authors: [Ada]', ['Ada']], ["authors: [ 'O''Neil' , \"B, C\",Dee Dee ]\nname: x", ["O'Neil", 'B, C', 'Dee Dee']], ['authors:\n- Ada\n\n  - "Bob"\nname: x', ['Ada', 'Bob']],
  ['name: x', []], ['authors: []', []], ['authors:', []],
  // Anything the game could read another way.
  ['authors: Ada', null], ['authors: [Ada]\nauthors: [Bob]', null], ['authors: [Ada\n, Bob]', null], ['authors: [Ada]\n  , x', null], ['authors: ["A\\u0062"]', null],
  ['authors: [yes]', null], ['authors: [1.5]', null], ['authors: [&a Ada, *a]', null], ['authors: [Ada: x]', null], ['authors: [Ada] # me', null], ['authors:\n  - Ada\n    Bob', null],
])('reads the names in %j the way the game does, or not at all', (text, names) => expect(readAuthors(Buffer.from(text))).toEqual(names));
