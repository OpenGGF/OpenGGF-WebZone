import { crc32, deflateRawSync } from 'node:zlib';
import { hash } from './harness';

// Small writers for well-formed and deliberately broken files. No compiler,
// engine or real mod is involved.
type Constant = [number, ...(number | string)[]];
export interface ClassSpec {
  name?: string; calls?: [string, string, string][]; types?: string[]; strings?: string[]; natives?: string[]; major?: number;
}
export function classFile({ name = 'demo/DemoMod', calls = [], types = [], strings = [], natives = [], major = 69 }: ClassSpec = {}) {
  const pool: Buffer[] = [];
  const add = ([tag, ...values]: Constant) => {
    if (tag === 1) {
      const text = Buffer.from(String(values[0]));
      pool.push(Buffer.concat([Buffer.from([1, text.length >> 8, text.length & 255]), text]));
    } else pool.push(Buffer.from([tag, ...values.flatMap(v => [Number(v) >> 8, Number(v) & 255])]));
    return pool.length;
  };
  const utf8 = (value: string) => add([1, value]);
  const type = (value: string) => add([7, utf8(value)]);
  const self = type(name);
  const parent = type('java/lang/Object');
  for (const value of types) type(value);
  for (const value of strings) add([8, utf8(value)]);
  for (const [owner, member, descriptor] of calls) add([10, type(owner), add([12, utf8(member), utf8(descriptor)])]);
  const methods = natives.map(n => [utf8(n), utf8('()V')]);
  const u2 = (...values: number[]) => Buffer.from(values.flatMap(v => [v >> 8, v & 255]));
  return Buffer.concat([Buffer.from('cafebabe', 'hex'), u2(0, major, pool.length + 1), ...pool, u2(0x21, self, parent, 0, 0, methods.length),
    ...methods.map(([n, d]) => u2(0x101, n, d, 0)), u2(0)]);
}

export interface Entry {
  name: string; data?: string | Buffer; mode?: number; stored?: boolean; flags?: number; size?: number; localName?: string; method?: number; extra?: Buffer; localExtra?: Buffer;
}
export function zip(entries: Entry[], { before = '', between = '', comment = '' } = {}) {
  const parts: Buffer[] = [Buffer.from(before)];
  const directory: Buffer[] = [];
  let offset = before.length;
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    const method = e.method ?? (e.stored || !data.length ? 0 : 8);
    const packed = method ? deflateRawSync(data, { level: 9 }) : data;
    const name = Buffer.from(e.name);
    const local = Buffer.from(e.localName ?? e.name);
    const flags = (e.flags ?? 0) | (/^[\x00-\x7f]*$/.test(e.name) ? 0 : 0x800);
    const shared = Buffer.alloc(26);
    [20, flags, method, 0, 0].forEach((n, i) => shared.writeUInt16LE(n, i * 2));
    [crc32(data), packed.length, e.size ?? data.length].forEach((n, i) => shared.writeUInt32LE(n, 10 + i * 4));
    shared.writeUInt16LE(local.length, 22);
    const extra = e.extra ?? Buffer.alloc(0);
    const localExtra = e.localExtra ?? Buffer.alloc(0);
    shared.writeUInt16LE(localExtra.length, 24);
    parts.push(Buffer.from('504b0304', 'hex'), shared, local, localExtra, packed, Buffer.from(between));
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    shared.copy(central, 6, 0, 22);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(((e.mode ?? (e.name.endsWith('/') ? 0o040755 : 0o100644)) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name, extra);
    offset += 30 + local.length + localExtra.length + packed.length + between.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, index, end, Buffer.from(comment)]);
}

export const manifest = (changes: Record<string, string | null> = {}) => Object.entries({
  formatVersion: '1', id: 'demo-mod', name: 'Demo Mod', version: '1.0.0', authors: '[Tester]', description: 'A made-up test mod.',
  engineApiRange: '">=0.8.0 <0.9.0"', type: 'patch', baseGame: 'any', entrypoint: 'demo.DemoMod', dependencies: '[]',
  audioOverrides: '{}', artOverrides: '{}', ...changes,
}).filter(([, v]) => v !== null).map(([k, v]) => k + ': ' + v + '\n').join('');

const manifestPath = 'META-INF/openggf-mod.yaml';
export const jarFile = (spec: ClassSpec = {}, extra: Entry[] = [], changes = {}) => zip([
  { name: manifestPath, data: manifest(changes) }, { name: 'demo/DemoMod.class', data: classFile(spec) }, ...extra]);
export const sourceZip = (extra: Entry[] = [], changes = {}, root = 'demo-mod/') => zip([
  { name: root + 'src/main/resources/' + manifestPath, data: manifest(changes) },
  { name: root + 'src/main/java/demo/DemoMod.java', data: 'package demo; public class DemoMod {}' }, ...extra]);

export function javaPayload(files = [jarFile(), sourceZip()], changes = {}) {
  return {
    mod: 'demo-mod', kind: 'JAVA', games: ['s2', 's1'], version: '1.0.0', rights: true, repository: 'https://git.invalid/demo-mod',
    notes: 'First version', licence: 'MIT', provenance: 'Made for this test',
    files: files.map(bytes => ({ size: bytes.length, sha256: hash(bytes) })), ...changes,
  };
}
export const facts = {
  name: 'Demo Mod', api: '>=0.8.0 <0.9.0', type: 'patch', baseGame: 'any', entrypoint: 'demo.DemoMod', classes: 1, javaVersion: 25,
  packages: ['demo (1)'], uses: { network: { count: 1, examples: ['java.net.Socket in demo.DemoMod'] } }, addresses: [], nativeFiles: [],
  noSource: [], notRun: [], jarFiles: 2, sourceFiles: 2, javaFiles: 1,
};
