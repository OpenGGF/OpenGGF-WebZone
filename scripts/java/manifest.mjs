// The one strict reader for openggf-mod.yaml. The checker, the build and the
// form in the creator's browser all use it, so they can't disagree.
export class Rejected extends Error {
  constructor(issue, message) {
    super(message);
    this.issue = issue;
  }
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
