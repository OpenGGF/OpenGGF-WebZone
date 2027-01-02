// Reads names from a class file. Nothing is loaded, linked or run, and no Java
// process sees the submission here.
const sizes = { 3: 4, 4: 4, 5: 8, 6: 8, 7: 2, 8: 2, 9: 4, 10: 4, 11: 4, 12: 4, 15: 3, 16: 2, 17: 4, 18: 4, 19: 2, 20: 2 };

export function readClass(bytes) {
  const fail = () => { throw new RangeError('Malformed class file'); };
  if (bytes.readUInt32BE(0) !== 0xcafebabe) fail();
  const major = bytes.readUInt16BE(6);
  if (major < 45 || major > 69) fail(); // Java 25
  const count = bytes.readUInt16BE(8);
  const pool = new Array(count);
  let at = 10;
  const take = n => {
    at += n;
    if (at > bytes.length) fail();
    return at - n;
  };
  for (let i = 1; i < count; i++) {
    const tag = bytes[take(1)];
    if (tag === 1) {
      const length = bytes.readUInt16BE(take(2));
      const start = take(length);
      pool[i] = { tag, start, length };
      continue;
    }
    if (!sizes[tag]) fail();
    pool[i] = { tag, at: take(sizes[tag]) };
    if (tag === 5 || tag === 6) i++;
  }
  const text = index => {
    const entry = pool[index];
    if (entry?.tag !== 1) fail();
    return entry.text ??= bytes.toString('utf8', entry.start, entry.start + entry.length);
  };
  const type = index => pool[index]?.tag === 7 ? text(bytes.readUInt16BE(pool[index].at)) : fail();

  take(2);
  const name = type(bytes.readUInt16BE(take(2)));
  const parent = bytes.readUInt16BE(take(2));
  if (parent) type(parent);
  for (let n = bytes.readUInt16BE(take(2)); n > 0; n--) type(bytes.readUInt16BE(take(2)));
  const attributes = () => {
    for (let n = bytes.readUInt16BE(take(2)); n > 0; n--) {
      take(2);
      take(bytes.readUInt32BE(take(4)));
    }
  };
  const natives = [];
  for (const methods of [false, true]) {
    for (let n = bytes.readUInt16BE(take(2)); n > 0; n--) {
      const flags = bytes.readUInt16BE(take(2));
      const member = text(bytes.readUInt16BE(take(2)));
      take(2);
      attributes();
      if (methods && flags & 0x100) natives.push(member);
    }
  }
  attributes();
  if (at !== bytes.length) fail();

  const types = [];
  const members = [];
  const strings = [];
  const constants = [];
  for (const entry of pool) {
    if (!entry) continue;
    if (entry.tag === 7) types.push(text(bytes.readUInt16BE(entry.at)).replace(/^\[+L?|;$/g, ''));
    if (entry.tag === 1 && entry.length >= 7) {
      const value = bytes.toString('latin1', entry.start, entry.start + entry.length);
      if (/:\/\//.test(value)) strings.push(value);
    }
    if (entry.tag === 8) constants.push(text(bytes.readUInt16BE(entry.at)));
    if (entry.tag >= 9 && entry.tag <= 11) {
      const pair = pool[bytes.readUInt16BE(entry.at + 2)];
      if (pair?.tag !== 12) fail();
      members.push({ owner: type(bytes.readUInt16BE(entry.at)).replace(/^\[+L?|;$/g, ''),
        name: text(bytes.readUInt16BE(pair.at)), descriptor: text(bytes.readUInt16BE(pair.at + 2)) });
    }
  }
  return { name, major, types, members, strings, constants, natives };
}
