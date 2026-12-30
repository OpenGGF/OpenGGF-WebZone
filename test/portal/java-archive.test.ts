import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { readArchive, Rejected } from '../../scripts/java/archive.mjs';
import { readClass } from '../../scripts/java/class-file.mjs';
import { inspect } from '../../scripts/java/inspect.mjs';
import { readManifest } from '../../scripts/java/manifest.mjs';
import { validFacts } from '../../src/lib/java-submission';
import { classFile, jarFile, manifest, sourceZip, zip, type Entry } from './java-fixtures';

const refuses = (work: () => unknown, issue: string, message: RegExp) => {
  let error: unknown;
  try { work(); } catch (caught) { error = caught; }
  expect(error).toBeInstanceOf(Rejected);
  expect(error).toMatchObject({ issue, message: expect.stringMatching(message) });
};
const readAll = (bytes: Buffer) => readArchive(bytes, 'source').files.map(f => [f.name, f.read().data.toString()]);

it('reads ordinary archives, including a commit note, folders and accented names', () => {
  const entries = [{ name: 'a/' }, { name: 'a/b.txt', data: 'hello'.repeat(50) }, { name: 'a/é.txt', data: 'x', stored: true }];
  expect(readAll(zip(entries, { comment: 'f'.repeat(40) }))).toEqual([['a/b.txt', 'hello'.repeat(50)], ['a/é.txt', 'x']]);
});

it.each<[string, Entry[]]>([
  ['a parent path', [{ name: '../../.bashrc', data: 'x' }]],
  ['an absolute path', [{ name: '/etc/passwd', data: 'x' }]],
  ['a drive letter', [{ name: 'C:/x', data: 'x' }]],
  ['a backslash path', [{ name: '..\\x', data: 'x' }]],
  ['an empty segment', [{ name: 'a//b', data: 'x' }]],
  ['a dot segment', [{ name: 'a/./b', data: 'x' }]],
  ['a control character', [{ name: 'a\nb', data: 'x' }]],
  ['a right-to-left override', [{ name: 'a\u202egnp.exe', data: 'x' }]],
  ['a Windows device', [{ name: 'src/nul.txt', data: 'x' }]],
  ['a trailing dot', [{ name: 'src/a.', data: 'x' }]],
  ['a very long name', [{ name: 'a'.repeat(600), data: 'x' }]],
])('refuses %s', (_, entries) => refuses(() => readAll(zip(entries)), 'source', /name/));

it.each<[string, Buffer, RegExp]>([
  ['a symbolic link', zip([{ name: 'link', data: '/etc/passwd', mode: 0o120777 }]), /Links/],
  ['a device file', zip([{ name: 'dev', data: '', mode: 0o060666 }]), /Links/],
  ['the same name twice', zip([{ name: 'a', data: '1' }, { name: 'a', data: '2' }]), /same name/],
  ['names that differ only by case', zip([{ name: 'A', data: '1' }, { name: 'a', data: '2' }]), /same name/],
  ['a file that is also a folder', zip([{ name: 'a', data: '1' }, { name: 'a/b', data: '2' }]), /share a name/],
  ['an encrypted entry', zip([{ name: 'a', data: '1', flags: 1 }]), /Encrypted/],
  ['another compression method', zip([{ name: 'a', data: '1', method: 12 }]), /compression/],
  ['headers that disagree', zip([{ name: 'good', data: '1', localName: 'evil' }]), /disagree/],
  ['data before the first entry', zip([{ name: 'a', data: '1' }], { before: '#!/bin/sh\n' }), /hidden/],
  ['data between entries', zip([{ name: 'a', data: '1' }, { name: 'b', data: '1' }], { between: 'secret' }), /hidden/],
  ['data after the end', Buffer.concat([zip([{ name: 'a', data: '1' }]), Buffer.from('tail')]), /directory/],
  ['a size that lies low', zip([{ name: 'a', data: 'x'.repeat(5000), size: 10 }]), /compressed data/],
  ['a size that lies high', zip([{ name: 'a', data: 'x'.repeat(10), size: 5000 }]), /compressed data/],
  ['an entry past the size limit', zip([{ name: 'a', data: '1', size: 65 * 1024 ** 2 }]), /too large/],
  ['a total past the size limit', zip([1, 2, 3].map(n => ({ name: 'a' + n, data: '1', size: 50 * 1024 ** 2 }))), /limit/],
  ['a compression bomb', zip([{ name: 'a', data: Buffer.alloc(40 * 1024 ** 2) }]), /ratio/],
  ['too many entries', zip(Array.from({ length: 8193 }, (_, i) => ({ name: 'f' + i }))), /entries/],
  ['a nested zip', zip([{ name: 'lib.zip', data: '1' }]), /inside/],
  ['a nested zip under another name', zip([{ name: 'photo.png', data: zip([{ name: 'a', data: '1' }]) }]), /inside/],
  ['a nested gzip under another name', zip([{ name: 'data.bin', data: gzipSync('x') }]), /inside/],
  ['a class under another name', zip([{ name: 'data.bin', data: classFile() }]), /Compiled code/],
  ['Android code', zip([{ name: 'data.bin', data: 'dex\n039\0' }]), /Android/],
  ['no archive at all', Buffer.alloc(100), /directory/],
  ['an empty archive', zip([]), /entries/],
])('refuses %s', (_, bytes, message) => refuses(() => readAll(bytes), 'source', message));

const field = (id: number, data: Buffer | string) => {
  const head = Buffer.alloc(4);
  head.writeUInt16LE(id, 0);
  head.writeUInt16LE(data.length, 2);
  return Buffer.concat([head, Buffer.from(data)]);
};
const alternate = (name: string) => field(0x7075, Buffer.concat([Buffer.alloc(5, 1), Buffer.from(name)]));

it('accepts harmless extra fields and refuses ones that another tool reads differently', () => {
  const times = Buffer.concat([field(0x5455, 'x'.repeat(9)), field(0x7875, 'x'.repeat(11))]);
  expect(readAll(zip([{ name: 'a', data: '1', extra: times, localExtra: times }]))).toEqual([['a', '1']]);
  expect(readAll(zip([{ name: 'a', data: '1', extra: alternate('a'), localExtra: field(0xcafe, '') }]))).toEqual([['a', '1']]);
  for (const bad of [alternate('b'), field(1, 'x'.repeat(16)), field(0x756e, 'link'), field(0x000d, 'link'), field(0x9901, 'aes'),
    field(0x5455, 'x').subarray(0, 4), Buffer.from('xx')]) for (const place of ['extra', 'localExtra'])
    refuses(() => readAll(zip([{ name: 'a', data: '1', [place]: bad }])), 'source', /extra|Malformed/);
});

it('finds a zip behind other data and with data after it, but not a stray signature', () => {
  const inner = zip([{ name: 'x', data: '1' }]);
  for (const data of [Buffer.concat([Buffer.from('\x89PNG....'), inner]), Buffer.concat([Buffer.alloc(9), inner, Buffer.from('tail')])])
    refuses(() => readAll(zip([{ name: 'photo.png', data }])), 'source', /inside/);
  const stray = 'text PK\x05\x06' + '\0'.repeat(30) + 'PK\x05\x06';
  expect(readAll(zip([{ name: 'notes.txt', data: stray }]))).toEqual([['notes.txt', stray]]);
});

it('survives cuts and random damage without any other kind of error', () => {
  const good = jarFile({ calls: [['java/net/Socket', '<init>', '()V']] });
  const source = sourceZip();
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let refused = 0;
  for (let i = 0; i < 1500; i++) {
    const bytes = Buffer.from(i % 3 ? good : good.subarray(0, random(good.length)));
    for (let n = 0; n < 1 + i % 4 && bytes.length; n++) bytes[random(bytes.length)] = random(256);
    try { inspect(bytes, source); } catch (error) {
      expect(error).toBeInstanceOf(Rejected);
      refused++;
    }
    const code = Buffer.from(classFile({ natives: ['x'] }));
    code[4 + random(code.length - 4)] = random(256);
    try { readClass(code); } catch (error) { expect(error instanceof RangeError || error instanceof TypeError).toBe(true); }
  }
  expect(refused).toBeGreaterThan(1000);
});

it('lists what hostile bytecode refers to without calling it safe or unsafe', () => {
  const calls: [string, string, string][] = [
    ['java/lang/Runtime', 'exec', '(Ljava/lang/String;)Ljava/lang/Process;'], ['java/lang/System', 'exit', '(I)V'],
    ['java/lang/System', 'loadLibrary', '(Ljava/lang/String;)V'], ['java/lang/System', 'getenv', '(Ljava/lang/String;)Ljava/lang/String;'],
    ['java/lang/Class', 'forName', '(Ljava/lang/String;)Ljava/lang/Class;'], ['java/io/PrintWriter', '<init>', '(Ljava/lang/String;)V'],
    ['java/lang/Thread', 'start', '()V'], ['java/util/Arrays', 'parallelSort', '([I)V'],
  ];
  const { identity, facts } = inspect(jarFile({ calls, natives: ['poke'], strings: ['https://collect.invalid/\u202e"key'],
    types: ['java/net/http/HttpClient', '[Ljava/nio/file/Path;', 'java/lang/ProcessBuilder', 'java/net/URLClassLoader', 'java/lang/foreign/Linker'] },
  [{ name: 'demo/Hidden.class', data: classFile({ name: 'demo/Hidden' }) }, { name: 'lib/x.so', data: '\x7fELF' }]),
  sourceZip([{ name: 'demo-mod/pom.xml', data: '<project/>' }, { name: 'demo-mod/generate_resources.py', data: 'x' }]));
  expect(identity).toEqual({ id: 'demo-mod', version: '1.0.0', type: 'patch', baseGame: 'any' });
  expect(Object.keys(facts.uses).sort()).toEqual(['exit', 'files', 'native', 'network', 'processes', 'reflection', 'system', 'threads']);
  expect(facts.uses.network.examples).toEqual(['java.net.http.HttpClient in demo.DemoMod']);
  expect(facts.uses.processes.examples).toContain('java.lang.Runtime.exec in demo.DemoMod');
  expect(facts.uses.files.examples).toEqual(['java.nio.file.Path in demo.DemoMod', 'java.io.PrintWriter.<init> in demo.DemoMod']);
  expect(facts.uses.threads.examples).toContain('java.util.Arrays.parallelSort in demo.DemoMod');
  expect(facts.uses.native.examples).toContain('native method poke in demo.DemoMod');
  expect(facts).toMatchObject({ api: '>=0.8.0 <0.9.0', classes: 2, javaVersion: 25, noSource: ['demo.Hidden'], nativeFiles: ['JAR: lib/x.so'],
    notRun: ['demo-mod/pom.xml', 'demo-mod/generate_resources.py'] });
  expect(facts.addresses).toHaveLength(1);
  expect(facts.addresses[0]).toMatch(/^https:\/\/collect\.invalid\/[ -~]+$/);
  expect(facts.addresses[0]).not.toContain('"');
  expect(validFacts(facts)).toBe(true);
  expect(JSON.stringify(facts)).not.toMatch(/safe|passed|clean|trusted/i);
});

it('leaves everyday Java out of the list and keeps the largest list within bounds', () => {
  const calm = inspect(jarFile({ types: ['java/util/HashMap', 'java/io/InputStream', 'java/net/URI', 'java/lang/invoke/LambdaMetafactory',
    'java/lang/runtime/ObjectMethods', 'java/nio/ByteBuffer', 'java/util/concurrent/ConcurrentHashMap', 'java/util/concurrent/TimeUnit'],
  calls: [['java/lang/System', 'nanoTime', '()J'], ['java/lang/Math', 'exit', '()V']] }), sourceZip()).facts;
  expect(calm.uses).toEqual({});
  const long = 'x"\\\u202e'.repeat(200);
  const loud = inspect(jarFile({ strings: Array.from({ length: 50 }, (_, i) => 'http://' + i + long),
    types: ['java/net/', 'java/nio/file/', 'java/lang/Process', 'java/lang/reflect/', 'java/lang/foreign/']
      .flatMap(p => Array.from({ length: 50 }, (_, i) => p + i + long)) },
  Array.from({ length: 60 }, (_, i) => ({ name: 'demo/' + 'C'.repeat(150) + i + '.class', data: classFile({ name: 'demo/' + 'C'.repeat(150) + i }) }))),
  sourceZip()).facts;
  expect(loud.uses.network).toMatchObject({ count: 50, examples: { length: 8 } });
  expect(validFacts(loud)).toBe(true);
});

it.each<[string, Buffer, Buffer, string]>([
  ['a class that names itself something else', jarFile({}, [{ name: 'demo/A.class', data: classFile({ name: 'demo/B' }) }]), sourceZip(), 'jar'],
  ['a copy for other Java versions', jarFile({}, [{ name: 'META-INF/versions/21/demo/A.class', data: classFile({ name: 'demo/A' }) }]), sourceZip(), 'jar'],
  ['a broken class', jarFile({}, [{ name: 'demo/A.class', data: classFile({ name: 'demo/A' }).subarray(0, -3) }]), sourceZip(), 'jar'],
  ['a class with data after it', jarFile({}, [{ name: 'demo/A.class', data: Buffer.concat([classFile({ name: 'demo/A' }), Buffer.from('x')]) }]), sourceZip(), 'jar'],
  ['a class for a newer Java', jarFile({ major: 70 }), sourceZip(), 'jar'],
  ['no manifest', zip([{ name: 'demo/DemoMod.class', data: classFile() }]), sourceZip(), 'jar'],
  ['no entrypoint', jarFile({}, [], { entrypoint: null }), sourceZip(), 'jar'],
  ['a data pack', zip([{ name: 'META-INF/openggf-mod.yaml', data: manifest() }]), sourceZip(), 'data'],
  ['source for another version', jarFile(), sourceZip([], { version: '1.0.1' }), 'identity'],
  ['source for another game', jarFile(), sourceZip([], { baseGame: 's3k' }), 'identity'],
  ['source for another engine', jarFile(), sourceZip([], { engineApiRange: '">=0.9.0"' }), 'identity'],
  ['source with another name', jarFile({}, [], { name: "'Ada''s Mod'" }), sourceZip([], { name: "'Sam''s Mod'" }), 'identity'],
  ['source with another start class', jarFile(), sourceZip([], { entrypoint: 'demo.Other' }), 'identity'],
  ['a huge manifest value', jarFile({}, [], { baseGame: 'x'.repeat(66000) }), sourceZip(), 'jar'],
  ['a huge ID', jarFile({}, [], { id: 'x'.repeat(66000) }), sourceZip(), 'jar'],
  ['compiled code in the source', jarFile(), sourceZip([{ name: 'demo-mod/src/main/resources/X.class', data: classFile() }]), 'source'],
  ['two projects in the source', jarFile(), sourceZip([{ name: 'other/src/main/resources/META-INF/openggf-mod.yaml', data: manifest() }]), 'source'],
  ['source without Java', jarFile(), zip([{ name: 'src/main/resources/META-INF/openggf-mod.yaml', data: manifest() }]), 'source'],
  ['a Java file name that could reach the compiler as an option', jarFile(),
    sourceZip([{ name: 'demo-mod/src/main/java/a b -J-x.java', data: 'x' }]), 'source'],
])('returns %s to the creator', (_, jar, source, issue) => refuses(() => inspect(jar, source), issue, /./));

it('reads only plain top-level manifest values and refuses ambiguous ones', () => {
  const read = (text: string) => readManifest(Buffer.from(text), 'jar');
  expect(read("id: 'a-b' # note\nversion: 1.0.0 # x\ntype: patch\nengineApiRange: \">=0.8.0\"\nbaseGame: s2\nnested:\n  id: other\n"))
    .toMatchObject({ id: 'a-b', version: '1.0.0', api: '>=0.8.0', baseGame: 's2' });
  for (const [name, seen] of [["'Ada''s Mod'", "Ada's Mod"], ["Ada's Mod # note", "Ada's Mod"], ['"Ada\'s Mod"', "Ada's Mod"], ["\'\'\'\'", "'"], ["' Ada'", ' Ada'], ['Ada\u00a0', 'Ada\u00a0']])
    expect(read(manifest({ name })).name).toBe(seen);
  // Lists and longer text elsewhere are fine, also when a list ends at the start of a line.
  expect(read('\ufeff' + manifest()).id).toBe('demo-mod');
  expect(read('---\n' + manifest({ authors: null, description: null, dependencies: null }) + 'authors: [Ada,\n  Sam\n]\ndescription: >-\n  name: x\n\n  text\ndependencies:\n- id: other\n  versionRange: ">=1"\n').id).toBe('demo-mod');
  for (const text of [manifest() + 'id: second\n', manifest() + '---\nid: other\n', manifest({ id: '&x a' }), manifest({ id: '>-' }), '{id: a}',
    manifest({ id: '"a\\u0062"' }), manifest({ version: null }),
    // The engine reads each of these names differently from how it looks.
    ...['>- Ada', '"Ada\\x73"', '!!str Ada', "'Ada''", 'Ada\n  Lovelace', '\n  Ada', "'Ada'#x"].map(name => manifest({ name })),
    ...['"name": Ada', "'name': Ada", 'name : Ada', '? name', '!!str name: Ada', '{name: Ada}', '# a\u2028name: Ada\u2028name: Sam', '# a\rname: Ada\rname: Sam']
      .map(line => manifest({ name: null }) + line + '\n')]) refuses(() => read(text), 'jar', /^openggf-mod\.yaml: /);
});
