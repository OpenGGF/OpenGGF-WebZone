// Reads the zips people really send and writes the plain kind the checker takes.
// It runs in the creator's own browser and reads only the entries it is asked for.
export class Problem extends Error {}

export interface Item { path: string; size: number; bytes(): Promise<Uint8Array<ArrayBuffer>> }

export const maxExpanded = 128 * 1024 ** 2;
const maxItem = 64 * 1024 ** 2;
const maxItems = 200_000;
const broken = 'That file is damaged or only partly saved. Zip it again, or choose the folder itself.';

let table: Uint32Array | undefined;
export function crc32(bytes: Uint8Array) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  let crc = -1;
  for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

async function view(blob: Blob, start: number, length: number) {
  const bytes = await blob.slice(start, start + length).arrayBuffer();
  if (bytes.byteLength !== length) throw new Problem(broken);
  return new DataView(bytes);
}

async function stream(bytes: Uint8Array<ArrayBuffer>, step: CompressionStream | DecompressionStream, limit: number) {
  const reader = new Blob([bytes]).stream().pipeThrough(step).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > limit) throw new Problem(broken);
    parts.push(value);
  }
  const result = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { result.set(part, at); at += part.length; }
  return result;
}

// Windows tools use backslashes, macOS splits accents from their letters and
// older tools don't say which alphabet they used.
export function tidyPath(path: string) {
  return path.replaceAll('\\', '/').replace(/^(\.?\/)+/, '').normalize('NFC');
}
function decode(raw: Uint8Array) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); }
  catch { return new TextDecoder('windows-1252').decode(raw); }
}

/** Every file in the zip, by name. Nothing is unpacked until its bytes are asked for. */
export async function openZip(blob: Blob): Promise<Item[]> {
  const tail = Math.min(blob.size, 65535 + 22 + 20);
  if (tail < 22) throw new Problem(broken);
  const end = await view(blob, blob.size - tail, tail);
  let at = tail - 22;
  while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at--;
  if (at < 0) throw new Problem(broken);
  let count = end.getUint16(at + 10, true);
  let size = end.getUint32(at + 12, true);
  let start = end.getUint32(at + 16, true);
  if (at >= 20 && end.getUint32(at - 20, true) === 0x07064b50) {
    const wide = await view(blob, Number(end.getBigUint64(at - 12, true)), 56);
    count = Number(wide.getBigUint64(32, true));
    size = Number(wide.getBigUint64(40, true));
    start = Number(wide.getBigUint64(48, true));
  }
  if (count > maxItems || size > 64 * 1024 ** 2) throw new Problem('That zip has too many files in it. Choose just your mod’s folder.');
  const directory = await view(blob, start, size);
  const items: Item[] = [];
  at = 0;
  try {
    for (let n = 0; n < count; n++) {
      if (directory.getUint32(at, true) !== 0x02014b50) throw new RangeError();
      const u16 = (offset: number) => directory.getUint16(at + offset, true);
      const u32 = (offset: number) => directory.getUint32(at + offset, true);
      const [flags, method, crc] = [u16(8), u16(10), u32(16)];
      let [packed, length, offset] = [u32(20), u32(24), u32(42)];
      const [nameLength, extraLength, commentLength] = [u16(28), u16(30), u16(32)];
      const link = (u32(38) >>> 16 & 0o170000) === 0o120000;
      const raw = new Uint8Array(directory.buffer, at + 46, nameLength);
      let name = decode(raw);
      for (let extra = at + 46 + nameLength, stop = extra + extraLength; extra + 4 <= stop;) {
        const [id, bytes] = [directory.getUint16(extra, true), directory.getUint16(extra + 2, true)];
        let field = extra + 4;
        if (id === 1) { // Large files keep their real numbers here.
          const next = () => Number(directory.getBigUint64((field += 8) - 8, true));
          if (length === 0xffffffff) length = next();
          if (packed === 0xffffffff) packed = next();
          if (offset === 0xffffffff) offset = next();
        } else if (id === 0x7075 && bytes > 5) name = decode(new Uint8Array(directory.buffer, field + 5, bytes - 5));
        extra += 4 + bytes;
      }
      at += 46 + nameLength + extraLength + commentLength;
      const path = tidyPath(name);
      if (!path || path.endsWith('/') || link || path.split('/').some(part => !part || part === '.' || part === '..')) continue;
      items.push({ path, size: length, async bytes() {
        if (flags & 1) throw new Problem('That zip has a password on it. Zip it again without one.');
        if (method && method !== 8) throw new Problem('We can’t open that kind of zip. Choose the folder itself, or zip it again as an ordinary .zip.');
        if (length > maxItem) throw new Problem(path + ' is too big. One file can be up to 64 MiB.');
        const local = await view(blob, offset, 30);
        if (local.getUint32(0, true) !== 0x04034b50) throw new Problem(broken);
        const from = offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
        const stored = new Uint8Array((await view(blob, from, packed)).buffer);
        const data = method ? await stream(stored, new DecompressionStream('deflate-raw'), length).catch(() => undefined) : stored;
        if (data?.length !== length || crc32(data) !== crc) throw new Problem(broken);
        return data;
      } });
    }
  } catch (error) {
    if (error instanceof RangeError) throw new Problem(broken);
    throw error;
  }
  return items;
}

/** A zip with no odd fields, fixed dates and sorted names. The same files always make the same zip. */
export async function makeZip(files: Map<string, Uint8Array<ArrayBuffer>>): Promise<Blob> {
  const body: (Uint8Array<ArrayBuffer> | ArrayBuffer)[] = [];
  const directory: typeof body = [];
  let offset = 0;
  let listed = 0;
  for (const path of [...files.keys()].sort()) {
    const data = files.get(path)!;
    const name = new TextEncoder().encode(path);
    const smaller = data.length ? await stream(data, new CompressionStream('deflate-raw'), Infinity) : data;
    const packed = smaller.length < data.length ? smaller : data;
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, name.length === path.length ? 0 : 0x800, true);
    entry.setUint16(10, packed === data ? 0 : 8, true);
    entry.setUint16(14, 0x21, true); // 1 January 1980
    entry.setUint32(16, crc32(data), true);
    entry.setUint32(20, packed.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    const local = new Uint8Array(30);
    new DataView(local.buffer).setUint32(0, 0x04034b50, true);
    local.set(new Uint8Array(entry.buffer, 6, 24), 4);
    body.push(local, name, packed);
    directory.push(entry.buffer, name);
    offset += 30 + name.length + packed.length;
    listed += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.size, true);
  end.setUint16(10, files.size, true);
  end.setUint32(12, listed, true);
  end.setUint32(16, offset, true);
  return new Blob([...body, ...directory, end.buffer], { type: 'application/zip' });
}
