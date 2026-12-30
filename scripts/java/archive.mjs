// Bounded ZIP reader for hostile uploads. It works on bytes in memory, never
// extracts to a path from the archive and accepts only the plain subset that
// ggfmod, git and ordinary desktop tools write.
import { crc32, inflateRawSync } from 'node:zlib';
import { Rejected } from './manifest.mjs';

export { Rejected };

export const limits = {
  jar: { entries: 8192, expanded: 128 * 1024 ** 2, entry: 64 * 1024 ** 2 },
  source: { entries: 8192, expanded: 128 * 1024 ** 2, entry: 64 * 1024 ** 2 },
};
const nameBytes = 512;
// Small archives of blank tiles compress very well. Judge the ratio on the whole
// archive, and only once it expands past this size.
const ratioFrom = 16 * 1024 ** 2;
const maxRatio = 100;

const archives = /\.(zip|jar|war|ear|aar|apk|7z|rar|tar|tgz|gz|bz2|xz|zst|lz4|lzma|cab|iso|jmod|whl)$/i;
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

// Tools find a ZIP by its directory at the end, whatever comes before it.
function holdsZip(data) {
  for (let at = data.indexOf('PK\x05\x06', 0, 'latin1'); at >= 0; at = data.indexOf('PK\x05\x06', at + 1, 'latin1')) {
    if (at + 22 > data.length) return false;
    if (at >= 20 && data.readUInt32LE(at - 20) === 0x07064b50) return true;
    const start = at - data.readUInt32LE(at + 12);
    if (start >= 0 && start < at && data.readUInt32LE(start) === 0x02014b50) return true;
  }
  return false;
}

// Times, owners and the JAR marker. Any other extra field could rename an entry,
// turn it into a link or change its size in another tool.
const extras = new Set([0x5455, 0x5855, 0x7855, 0x7875, 0x000a, 0xcafe]);
function plainExtras(extra, name) {
  let at = 0;
  while (at < extra.length) {
    const id = extra.readUInt16LE(at);
    const next = at + 4 + extra.readUInt16LE(at + 2);
    if (next > extra.length) return false;
    // Some tools repeat the name in UTF-8. Accept only the same name.
    if (!extras.has(id) && !(id === 0x7075 && extra.subarray(at + 9, next).equals(name))) return false;
    at = next;
  }
  return true;
}

function kind(data) {
  const magic = data.length >= 4 ? data.readUInt32BE(0) : 0;
  if (magic === 0x504b0304 || magic === 0x504b0506 || magic === 0x377abcaf || magic === 0x52617221 ||
      magic === 0x28b52ffd || magic === 0xfd377a58 || (magic >>> 8) === 0x1f8b08 ||
      (data.length >= 10 && data.toString('latin1', 0, 3) === 'BZh' && data.readUInt32BE(4) === 0x31415926) ||
      (data.length >= 262 && data.toString('latin1', 257, 262) === 'ustar')) return 'archive';
  if (holdsZip(data)) return 'archive';
  if (magic === 0xcafebabe) return 'class';
  if (magic === 0x6465780a) return 'dex';
  if (magic === 0x7f454c46 || [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) return 'native';
  if (data.length >= 64 && data.toString('latin1', 0, 2) === 'MZ') {
    const pe = data.readUInt32LE(60);
    if (pe + 4 <= data.length && data.readUInt32LE(pe) === 0x4550) return 'native';
  }
}

// `cap` is only for files we made or pinned ourselves.
export function readArchive(bytes, issue, cap = limits[issue]) {
  const check = (condition, message) => {
    if (!condition) throw new Rejected(issue, message);
  };
  // Nobody repairs an archive that only a broken or hostile tool would write.
  const safe = (condition, message) => {
    if (!condition) throw Object.assign(new Rejected(issue, message), { unsafe: true });
  };
  try {
    return read(bytes, cap, safe, check);
  } catch (error) {
    // Reads past the end of a truncated or inconsistent file land here. There
    // is no I/O in this module, so nothing here can be a passing fault.
    if (error instanceof RangeError || error instanceof TypeError) throw Object.assign(new Rejected(issue, 'Malformed archive'), { unsafe: true });
    throw error;
  }
}

function read(bytes, cap, check, checkContent) {
  let end = bytes.length - 22;
  const floor = Math.max(0, end - 65535);
  while (end >= floor && !(bytes.readUInt32LE(end) === 0x06054b50 && end + 22 + bytes.readUInt16LE(end + 20) === bytes.length)) end--;
  check(end >= floor && end >= 0, 'No ZIP directory');
  const count = bytes.readUInt16LE(end + 10);
  const size = bytes.readUInt32LE(end + 12);
  const start = bytes.readUInt32LE(end + 16);
  check(bytes.readUInt32LE(end + 4) === 0 && bytes.readUInt16LE(end + 8) === count, 'Split archive');
  check(count > 0 && count <= cap.entries, 'Too many entries');
  // Also rules out ZIP64 and data placed between the directory and its end record.
  check(start + size === end, 'Unexpected data around the directory');

  const entries = [];
  const seen = new Set();
  const folders = new Set();
  let at = start;
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    check(bytes.readUInt32LE(at) === 0x02014b50, 'Bad directory entry');
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const crc = bytes.readUInt32LE(at + 16);
    const packed = bytes.readUInt32LE(at + 20);
    const length = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30);
    const comment = bytes.readUInt16LE(at + 32);
    const disk = bytes.readUInt16LE(at + 34);
    const mode = bytes.readUInt32LE(at + 38) >>> 16;
    const offset = bytes.readUInt32LE(at + 42);
    const raw = bytes.subarray(at + 46, at + 46 + nameLength);
    check(plainExtras(bytes.subarray(at + 46 + nameLength, at + 46 + nameLength + extra), raw), 'Unsupported extra field');
    at += 46 + nameLength + extra + comment;
    check(at <= end, 'Bad directory entry');
    check(!(flags & ~0x080e) && disk === 0, 'Encrypted or unusual entry');
    check(method === 0 || method === 8, 'Unsupported compression');
    check(length <= cap.entry && (method || packed === length), 'Entry too large');
    expanded += length;
    check(expanded <= cap.expanded, 'Expands past the limit');

    const folder = raw.at(-1) === 0x2f;
    const name = entryName(raw, flags, folder, check);
    // Unix modes can appear whichever system the archive claims to come from.
    const type = mode & 0o170000;
    check(type === 0 || type === (folder ? 0o040000 : 0o100000), 'Links and special files are not allowed');
    const key = name.normalize('NFC').toLowerCase();
    check(!seen.has(key), 'Two entries have the same name');
    seen.add(key);
    for (let slash = key.indexOf('/'); slash >= 0; slash = key.indexOf('/', slash + 1)) folders.add(key.slice(0, slash));
    check(!folder || (length === 0 && packed <= 2), 'Folder with contents');
    entries.push({ name, folder, key, flags, method, crc, packed, length, offset, raw });
  }
  check(at === end, 'Bad directory size');
  check(expanded <= ratioFrom || expanded <= bytes.length * maxRatio, 'Compression ratio too high');
  check(entries.every(e => e.folder || !folders.has(e.key)), 'A file and a folder share a name');

  // Every byte must belong to one entry, so nothing can hide between them or be
  // read differently by another tool.
  let next = 0;
  for (const e of entries.toSorted((a, b) => a.offset - b.offset)) {
    check(e.offset === next && bytes.readUInt32LE(next) === 0x04034b50, 'Overlapping or hidden data');
    const nameLength = bytes.readUInt16LE(next + 26);
    e.start = next + 30 + nameLength + bytes.readUInt16LE(next + 28);
    check(bytes.readUInt16LE(next + 6) === e.flags && bytes.readUInt16LE(next + 8) === e.method &&
      bytes.subarray(next + 30, next + 30 + nameLength).equals(e.raw), 'Entry headers disagree');
    check(plainExtras(bytes.subarray(next + 30 + nameLength, e.start), e.raw), 'Unsupported extra field');
    const local = [14, 18, 22].map(n => bytes.readUInt32LE(next + n));
    const actual = [e.crc, e.packed, e.length];
    next = e.start + e.packed;
    if (e.flags & 8) {
      check(local.every((n, i) => n === 0 || n === actual[i]), 'Entry headers disagree');
      if (bytes.readUInt32LE(next) === 0x08074b50) next += 4;
      check(actual.every((n, i) => bytes.readUInt32LE(next + i * 4) === n), 'Bad data descriptor');
      next += 12;
    } else check(local.every((n, i) => n === actual[i]), 'Entry headers disagree');
    check(next <= start, 'Overlapping or hidden data');
  }
  check(next === start, 'Overlapping or hidden data');

  function contents(e) {
    const stored = bytes.subarray(e.start, e.start + e.packed);
    if (!e.method) {
      check(crc32(stored) === e.crc, 'Checksum mismatch');
      return stored;
    }
    let result;
    try {
      // One byte over the declared size stops a bomb that lies about its length.
      result = inflateRawSync(stored, { maxOutputLength: e.length + 1, info: true });
    } catch (error) {
      if (error.code === 'ERR_BUFFER_TOO_LARGE' || error.code?.startsWith('Z_') && error.code !== 'Z_MEM_ERROR')
        check(false, 'Bad compressed data');
      throw error;
    }
    check(result.engine.bytesWritten === e.packed && result.buffer.length === e.length &&
      crc32(result.buffer) === e.crc, 'Bad compressed data');
    return result.buffer;
  }
  return {
    files: entries.filter(e => !e.folder).map(e => ({ name: e.name, size: e.length, bytes: () => contents(e), read: () => {
      const data = contents(e);
      const found = kind(data);
      checkContent(!archives.test(e.name) && found !== 'archive', 'There’s an archive inside: ' + e.name);
      checkContent(!/\.dex$/i.test(e.name) && found !== 'dex', 'Compiled Android code: ' + e.name);
      checkContent(found !== 'class' || e.name.endsWith('.class'), 'Compiled code under another name: ' + e.name);
      return { data, native: found === 'native' };
    } })),
  };
}

function entryName(raw, flags, folder, check) {
  check(raw.length > 0 && raw.length <= nameBytes, 'Bad entry name');
  let name;
  try {
    name = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    check(false, 'Entry names must be UTF-8');
  }
  check(flags & 0x800 || /^[\x20-\x7e]+$/.test(name), 'Entry names must be marked as UTF-8');
  if (folder) name = name.slice(0, -1);
  check(!/[\\:*?"<>|\p{C}\p{Zl}\p{Zp}]/u.test(name), 'Unsafe entry name');
  check(name.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !reserved.test(part)),
    'Unsafe entry name');
  return name;
}
