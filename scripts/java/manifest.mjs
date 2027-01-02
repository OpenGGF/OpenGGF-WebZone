// The one strict reader for openggf-mod.yaml. The checker, the build and the
// form in the creator's browser all use it, so they can't disagree.
export class Rejected extends Error {
  constructor(issue, message) {
    super(message);
    this.issue = issue;
  }
}

// The names under `authors`, for comparing with what the creator typed. Null
// means the game's parser might read this line differently, so it gets
// rewritten. An empty list means nobody is named.
export function readAuthors(bytes) {
  let lines;
  try { lines = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replace(/^\ufeff/, '').split(/\r\n?|[\n\x85\u2028\u2029]/); } catch { return null; }
  const at = lines.flatMap((line, i) => /^authors:([ \t]|$)/.test(line) ? [i] : []);
  if (!at.length) return [];
  if (at.length > 1) return null;
  const one = `'(?:[^']|'')*'|"[^"\\\\]*"|[\\p{L}][^,:#"'[\\]{}\\t]*`;
  const name = text => text[0] === "'" ? text.slice(1, -1).replaceAll("''", "'") : text[0] === '"' ? text.slice(1, -1)
    : /^(true|false|yes|no|on|off|null|y|n)$/i.test(text.trim()) ? undefined : text.replace(/ +$/, '');
  // Room for 32 names of 192 characters, all quote marks.
  if (lines.slice(at[0]).some(line => line.length > 12800 && !/^[A-Za-z]/.test(line)) || lines[at[0]].length > 12800) return null;
  const value = lines[at[0]].slice('authors:'.length).trim();
  const rest = lines.slice(at[0] + 1);
  const names = [];
  if (value) {
    const inside = value.match(/^\[(.*)\]$/)?.[1].trim();
    if (inside === undefined || /^[ \t]+[^ \t#]/.test(rest.find(line => line.trim()) ?? '')) return null;
    if (!inside) return [];
    const item = new RegExp(`^[ \\t]*(${one})[ \\t]*(,|$)`, 'u');
    for (let left = inside; left && names.length <= 32;) {
      const found = left.match(item);
      if (!found) return null;
      names.push(name(found[1]));
      left = left.slice(found[0].length);
    }
  } else for (const line of rest) {
    if (/^([^ \t-]|$)/.test(line)) { if (line) break; continue; }
    const found = line.match(new RegExp(`^ *- +(${one}) *$`, 'u'));
    if (!found) return null;
    if (names.push(name(found[1])) > 32) return null;
  }
  return names.length > 32 || names.includes(undefined) ? null : names;
}

// Only the top-level scalars we use. The engine's own parser reads the full
// manifest when we build and validate the mod, so refuse any spelling of these
// that it could read differently from this.
export const read = new Set(['id', 'version', 'type', 'baseGame', 'engineApiRange', 'entrypoint', 'name']);
// Only what YAML itself drops. An odd space at the edge of a name still counts.
const trim = text => text?.replace(/^[ \t]+|[ \t]+$/g, '');
export function readManifest(bytes, issue) {
  const fail = message => { throw new Rejected(issue, 'openggf-mod.yaml: ' + message); };
  if (!bytes) fail('missing');
  if (bytes.length > 1024 ** 2) fail('larger than 1 MiB');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replace(/^\ufeff/, ''); } catch { fail('not saved as UTF-8 text'); }
  const values = {};
  let key;
  // YAML 1.1 also ends a line at these.
  for (const [i, line] of text.split(/\r\n?|[\n\x85\u2028\u2029]/).entries()) {
    const at = 'line ' + (i + 1) + ', ';
    if (/^[ \t]*(#|$)/.test(line) || (!i && /^---\s*$/.test(line))) continue;
    const field = line.match(/^([A-Za-z]+):(?:[ \t]+(.*))?$/s);
    if (!field) {
      // A value that goes on, a list, or the end of one. A quoted key would hide from us.
      if (read.has(key) && /^[ \t]/.test(line)) fail(at + 'put the whole ' + key + ' on one line');
      if (!/^([ \t]|-[ \t]|[\]}]+[ \t]*(#|$))/.test(line) || read.has(key)) fail(at + 'this isn’t a “setting: value” line');
      continue;
    }
    key = field[1];
    if (Object.hasOwn(values, key)) fail(at + key + ' is there twice');
    const value = trim(field[2] ?? '');
    const single = value.match(/^'((?:[^']|'')*)'(?:[ \t]+#.*)?$/);
    const scalar = single?.[1].replaceAll("''", "'") ?? (value.match(/^"([^"\\]*)"(?:[ \t]+#.*)?$/)?.[1] ??
      trim(value.match(/^([^\s"'[\]{}&*!|>%@`#,](?:(?![ \t]#).)*)/)?.[1]));
    if (scalar === undefined && read.has(key)) fail(at + 'write ' + key + ' as plain text on one line');
    values[key] = scalar ?? '';
  }
  const { id, version, type, baseGame, engineApiRange, entrypoint, name } = values;
  if (!id || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) fail('id needs lower-case letters, numbers and hyphens');
  if (!version || !/^\d{1,10}(\.\d{1,10}){2}$/.test(version)) fail('version needs three numbers, like 1.0.0');
  if (!engineApiRange || engineApiRange.length > 100) fail('engineApiRange is missing or too long');
  if ((entrypoint ?? '').length > 200) fail('entrypoint is too long');
  if (type !== 'standalone' && type !== 'patch') fail('type needs to be patch or standalone');
  if (type === 'standalone' && baseGame !== undefined) fail('a standalone game has no baseGame');
  if (type === 'patch' && !['any', 's1', 's2', 's3k', 'scd'].includes(baseGame)) fail('baseGame needs to be s1, s2, s3k, scd or any');
  return { id, version, type, baseGame: baseGame ?? null, api: engineApiRange, entrypoint: entrypoint ?? '', name: name || id };
}
