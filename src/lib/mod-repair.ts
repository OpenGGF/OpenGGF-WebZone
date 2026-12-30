// Fixes the packaging of one waiting submission. It works on a copy and may
// change openggf-mod.yaml, move files and leave files out. It can't edit any
// other file: every file it keeps has to match, byte for byte, one the creator
// sent. Runs in a sandbox. The checker, our build and a reviewer come after it.
import { FAILSAFE_SCHEMA, load } from 'js-yaml';
import { readAuthors, readManifest } from '../../scripts/java/manifest.mjs';
import { games } from './mod-catalogue';
import type { JavaGame } from './java-submission';
import { likely, manifestPath, near, parseManifest, settings, type Manifest } from './mod-manifest';
import { findMods, type Input } from './mod-package';
import { idPattern, sameAuthors, versionProblem } from './mod-submission';
import { makeZip, openZip, Problem, type Item } from './zip';

export interface Row {
  mod: string; version: string; notes: string; kind: string;
  games?: JavaGame[]; baseGame?: string;
  /** The names they typed for players to see. They win over the file and over `fixes`. */
  authors?: string[];
}
/** What a person at the desk can add when a file can't tell us. */
export interface Fixes { set?: Partial<Record<typeof settable[number], string>>; authors?: string[]; leaveOut?: string[] }
export const settable = ['id', 'version', 'name', 'description', 'type', 'baseGame', 'engineApiRange', 'entrypoint'] as const;
export interface Repair {
  /** Missing when a person has to look. `stuck` says why. */
  file?: Blob; changes: string[]; diff: string; stuck: string[];
  listing: { mod?: string; version?: string; games?: JavaGame[]; baseGame?: string; kind?: string };
  /** The pack still holds pictures for the creator kit to convert. */
  convert: boolean;
  /** Every picture the manifest names. */
  art: string[];
}

const plain = (value: string, limit = 100) => value.replace(/\p{C}/gu, '?').slice(0, limit);
const hash = async (data: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(n => n.toString(16).padStart(2, '0')).join('');
const quoted = (value: string) => /^[A-Za-z][\w .,!()/+-]*$/.test(value) && !/^(true|false|yes|no|on|off|null|y|n)$/i.test(value) && !/\s$/.test(value) ||
  /^\d+\.\d+\.\d+$/.test(value) ? value : "'" + value.replaceAll("'", "''") + "'";
const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
};

interface Wanted extends Fixes { row: Row; java: boolean; entrypoints: string[]; named: Set<string>; api: string }

/** Rewrites only the lines that are wrong. Comments and everything else stay. */
export function repairManifest(bytes: Uint8Array, { row, java, entrypoints, named, api, set = {}, authors }: Wanted) {
  const changes: string[] = [];
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
    changes.push('Saved openggf-mod.yaml as ordinary UTF-8 text');
  }
  let lines = text.replace(/^\ufeff/, '').split(/\r\n?|[\n\x85\u2028\u2029]/);
  if (!lines.at(-1)) lines.pop();
  const inset = Math.min(...lines.filter(line => line.trim()).map(line => line.match(/^\s*/)![0].length));
  if (inset && Number.isFinite(inset)) lines = lines.map(line => line.slice(inset));
  // Spelling and punctuation of the settings themselves.
  const have = () => new Set(lines.map(line => line.match(/^([A-Za-z]+):(?=\s|$)/)?.[1]).filter(key => key !== undefined));
  lines = lines.map(line => {
    const tidy = line.replace(/^[\t ]+/, space => space.replaceAll('\t', '  '));
    const found = tidy.match(/^(["']?)([A-Za-z][A-Za-z_ -]*?)\1[ \t]*[:=][ \t]*(.*)$/);
    if (!found || /^- /.test(tidy)) return tidy;
    const key = settings.includes(found[2]) ? found[2] : settings.find(each => !have().has(each) && near(each, found[2]));
    if (!key) return tidy;
    if (key !== found[2]) changes.push('Corrected the spelling of ' + key);
    let value = found[3].trim();
    if ((settable as readonly string[]).includes(key)) {
      value = value.replace(/^[“”„](.*)[“”]$/, '"$1"').replace(/^[‘’](.*)[‘’]$/, "'$1'");
      const mark = value[0];
      if ((mark === '"' || mark === "'") && !value.slice(1).includes(mark)) value = quoted(value.slice(1).trim());
      else if (!/^["'[{>|]/.test(value) && /:(\s|$)/.test(value)) value = quoted(value); // An unquoted "a: b".
    }
    const next = key + ':' + (value ? ' ' + value : '');
    return next.replace(/\s+/g, '') === tidy.replace(/\s+/g, '') && tidy.startsWith(key + ': ') ? tidy : next;
  });

  const block = (key: string) => {
    const from = lines.findIndex(line => line.startsWith(key + ':'));
    if (from < 0) return;
    let to = from + 1;
    while (to < lines.length && /^([ \t]+\S|-[ \t]|[\]}])/.test(lines[to])) to++;
    return [from, to] as const;
  };
  const put = (key: string, value: string, why = '') => {
    const at = block(key);
    const line = key + ': ' + value;
    if (at) lines.splice(at[0], at[1] - at[0], line);
    else if (key === 'formatVersion') lines.unshift(line);
    else lines.push(line);
    changes.push((at ? 'Set ' : 'Added ') + key + (value.length <= 80 ? (at ? ' to ' : ': ') + plain(value) : '') + why);
  };
  const read = () => {
    try {
      const root = load(lines.join('\n'), { schema: FAILSAFE_SCHEMA });
      return root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, unknown> : {};
    } catch { return undefined; }
  };
  const now = () => new TextEncoder().encode(lines.join('\n') + '\n');
  const root = read();
  if (!root) return { bytes: now(), changes, stuck: parseManifest(now(), java).problems };
  const said = parseManifest(now(), java);

  if (String(root.formatVersion ?? '') !== '1') put('formatVersion', '1');
  for (const key of Object.keys(root)) if (!settings.includes(key)) {
    const at = block(key);
    if (!at) continue;
    lines.splice(at[0], at[1] - at[0]);
    changes.push('Took out “' + plain(key, 40) + '”, which OpenGGF doesn’t use');
  }

  const guess = likely(said, java);
  // Their file is right about its own ID, unless the form had to change it
  // because it wasn't valid or somebody else has it.
  const id = set.id ?? (said.id && idPattern.test(said.id) && said.id !== 'openggf' && !row.mod.startsWith(said.id + '-') ? said.id : row.mod);
  if (id !== said.id) {
    if (said.id && named.has(said.id)) return { bytes: now(), changes, stuck: ['The code uses the ID “' + plain(said.id, 64) + '”, so changing it needs a person.'] };
    put('id', id);
  }
  // The form raises a version that's already out.
  const version = set.version ?? (newer(row.version, guess.version) ? row.version : guess.version);
  if (version !== said.version) put('version', version);
  const own = set.type ? set.type === 'standalone' : said.type === 'standalone' || said.type !== 'patch' && Boolean(row.games?.includes('own'));
  if (said.type !== (own ? 'standalone' : 'patch')) put('type', own ? 'standalone' : 'patch');
  if (own) {
    const at = block('baseGame');
    if (at) { lines.splice(at[0], at[1] - at[0]); changes.push('Took out baseGame, which a standalone game doesn’t use'); }
  } else {
    const only = row.games?.length === 1 ? row.games[0] : row.games ? 'any' : row.baseGame;
    const game = set.baseGame ?? guess.game ?? (only && only !== 'own' ? only : undefined);
    if (game && game !== said.baseGame) put('baseGame', game);
  }
  if (set.engineApiRange || !said.engineApiRange) put('engineApiRange', "'" + (set.engineApiRange ?? api).replaceAll("'", '') + "'");
  if (set.name || !said.name) put('name', quoted(set.name ?? id.replaceAll('-', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase())));
  if (set.description || !said.description) put('description', quoted((set.description ?? row.notes).replace(/\s+/g, ' ').trim().slice(0, 500)));
  // Never fall back to the GitHub name. Only the creator can say who they want to be.
  const people = row.authors ?? authors ?? said.authors;
  if (!people.length) return { bytes: now(), changes, stuck: ['Nobody has said which name players should see. Ask them, then put it in “authors”.'] };
  if (row.authors || authors ? !sameAuthors(readAuthors(now()), people) : !Array.isArray(root.authors)) {
    put('authors', '[' + people.map(each => "'" + each.replaceAll("'", "''") + "'").join(', ') + ']');
    if (row.authors) changes.splice(-1, 1, 'Set the display name to ' + plain(people.join(', '), 150));
  }
  if (java && (set.entrypoint || !said.entrypoint || !named.has('class ' + said.entrypoint)) && (set.entrypoint || entrypoints.length === 1)) {
    const main = set.entrypoint ?? entrypoints[0];
    if (main !== said.entrypoint) put('entrypoint', main);
  }
  for (const [key, value] of [['dependencies', '[]'], ['audioOverrides', '{}'], ['artOverrides', '{}']] as const) {
    const current = root[key];
    if (current && typeof current === 'object') {
      // An empty list where a map belongs, or the other way round.
      if (Array.isArray(current) !== (value === '[]') && !Object.keys(current).length) put(key, value);
    } else if (!current || typeof current === 'string' && !current.trim()) put(key, value);
  }

  // Then anything the strict reader still can't take on one line.
  for (let tries = 0; java && tries < settable.length; tries++) {
    try { readManifest(now(), ''); break; } catch (error) {
      const key = settable.find(each => (error as Error).message.includes(each));
      const value = key && (read()?.[key] as string | undefined);
      if (!key || typeof value !== 'string' || changes.some(change => change.startsWith('Rewrote ' + key))) break;
      const at = block(key)!;
      lines.splice(at[0], at[1] - at[0], key + ': ' + quoted(value.replace(/\s+/g, ' ').trim()));
      changes.push('Rewrote ' + key + ' on one line');
    }
  }
  if (!changes.length && new TextDecoder().decode(now()).trim() !== text.replace(/\r\n?/g, '\n').trim()) changes.push('Tidied the layout of openggf-mod.yaml');
  return { bytes: changes.length ? now() : bytes, changes, stuck: parseManifest(changes.length ? now() : bytes, java).problems };
}

function lineDiff(before: string, after: string) {
  const [a, b] = [before, after].map(text => text.replace(/^\ufeff/, '').split(/\r\n?|\n/).slice(0, 2000));
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out: string[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; } else if (i < a.length && (j === b.length || table[i + 1][j] >= table[i][j + 1])) out.push('-' + a[i++]);
    else out.push('+' + b[j++]);
  }
  return out;
}

const mainClass = /\bclass\s+([\p{L}\p{N}_$]+)[^{;]*\bimplements\b[^{;]*\bGgfMod\b/u;
const packed = /\.(zip|jar|war|ear|aar|apk|dex|7z|rar|tar|tgz|gz|bz2|xz|zst|lz4|lzma|cab|iso|jmod|whl|bk2)$/i;
const last = (path: string) => path.split('/').pop()!;
const text = (data: Uint8Array) => new TextDecoder().decode(data);

/** Paths the pack asks for, with the file they must mean when only the capitals or the folder are wrong. */
function misplaced(files: Map<string, Uint8Array>, root: string, manifest: Manifest) {
  const wanted = [...manifest.art];
  const list = files.get(root + 'audio/audio-manifest.yaml');
  if (manifest.music && list) try {
    const { tracks, sfx } = load(text(list), { schema: FAILSAFE_SCHEMA }) as Record<string, { assetPath?: string }[]>;
    for (const each of [...tracks ?? [], ...sfx ?? []]) if (each.assetPath) wanted.push(each.assetPath);
  } catch { /* The checker explains it. */ }
  const moves = new Map<string, string>();
  for (const path of new Set(wanted)) {
    if (files.has(root + path) || path.split('/').some(part => !part || part === '.' || part === '..')) continue;
    const like = [...files.keys()].filter(each => each.startsWith(root) && last(each).toLowerCase() === last(path).toLowerCase());
    if (like.length === 1 && !wanted.includes(like[0].slice(root.length))) moves.set(like[0], root + path);
  }
  return moves;
}

async function unpack(items: Item[]) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const item of items) files.set(item.path, await item.bytes());
  return files;
}

export async function repair(sent: Blob, row: Row, api: string, fixes: Fixes = {}): Promise<Repair> {
  const java = row.kind === 'JAVA';
  const result: Repair = { changes: [], diff: '', stuck: [], listing: {}, convert: false, art: [] };
  const stop = (...why: string[]) => ({ ...result, stuck: why.map(each => plain(each, 300)) });
  const isManifest = (path: string) => /(^|\/)META-INF\/openggf-mod\.ya?ml$/i.test(path);
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const place = (java ? 'src/main/resources/' : '') + manifestPath;
  let before: Map<string, Uint8Array<ArrayBuffer>>;
  let mod;
  let original: Uint8Array = new Uint8Array();
  let fixed;
  let theirs: string;
  const wasMoved = new Map<string, string>();
  try {
    let items = await openZip(sent);
    // A zip with only the finished pack or project inside it.
    if (!items.some(item => isManifest(item.path))) for (const item of items.filter(({ path, size }) => /\.(jar|zip)$/i.test(path) && size <= 64 * 1024 ** 2).slice(0, 12)) {
      const inner = await openZip(new Blob([await item.bytes()])).catch(() => []);
      if (!inner.some(each => isManifest(each.path)) || inner.some(each => each.path.endsWith(java ? '.java' : '.class')) !== java) continue;
      items = inner;
      result.changes.push('Took the mod out of ' + plain(last(item.path)));
      break;
    }
    if (items.reduce((n, item) => n + item.size, 0) > 128 * 1024 ** 2) return stop('It is too big when unpacked.');
    before = await unpack(items);
    // A name inside a folder, so the finder takes these as loose files.
    const inputs = (): Input[] => [...before].map(([path, data]) => ({ path: 'sent/' + (wasMoved.get(path) ?? path),
      file: new File([path === theirs ? new Uint8Array(fixed!.bytes) : data], last(path)) }));
    theirs = '';
    const { mods } = await findMods(inputs(), true);
    if (mods.length !== 1) return stop('There are ' + mods.length + ' mods in there: ' + mods.map(each => each.name).join(', '));
    theirs = mods[0].manifest?.replace(/^sent\//, '') ?? '';
    original = before.get(theirs) ?? original;

    const named = new Set<string>();
    const entrypoints: string[] = [];
    for (const [path, data] of before) if (path.endsWith('.java') && !/(^|\/)(build|target|out|test)\//.test(path.split('/src/main/')[0] + '/')) {
      const source = text(data).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, ' ');
      const folder = source.match(/^\s*package\s+([\p{L}\p{N}_$.]+)\s*;/mu)?.[1];
      const full = (name: string) => (folder ? folder + '.' : '') + name;
      for (const [, name] of source.matchAll(/\b(?:class|enum|record)\s+([\p{L}\p{N}_$]+)/gu)) named.add('class ' + full(name));
      const main = source.match(mainClass);
      if (main && !/\babstract\s*$/.test(source.slice(0, main.index))) entrypoints.push(full(main[1]));
      for (const [, word] of source.matchAll(/"([a-z0-9][a-z0-9-]{0,63})(?::[^"\n]*)?"/g)) named.add(word);
    }
    fixed = repairManifest(original, { ...fixes, row, java, entrypoints, named, api });
    result.changes.push(...fixed.changes);
    if (fixed.stuck.length) return stop(...fixed.stuck);
    if (!theirs) {
      const root = [...before.keys()].map(path => path.match(/^(.*?)src\/main\/java\//)?.[1]).find(path => path !== undefined);
      theirs = (root === undefined ? '' : root + 'src/main/resources/') + manifestPath;
      before.set(theirs, new Uint8Array());
    }
    if (!java) for (const [from, to] of misplaced(before, theirs.slice(0, -manifestPath.length), parseManifest(fixed.bytes, false))) wasMoved.set(from, to);
    mod = await (await findMods(inputs(), true)).mods[0].build();
  } catch (error) {
    if (error instanceof Problem) return stop(error.message);
    throw error;
  }
  if (mod.empty) return stop(mod.empty);
  if ((mod.kind === 'JAVA') !== java) return stop(java ? 'There’s no Java code in this Java mod.' : 'There’s Java code in this data pack.');
  if (!java && mod.manifest.music && mod.manifest.art.length) return stop('It changes both music and art, so it has to become two packs.');
  const found = java ? mod.source : mod.jar;
  if (!found) return stop('There’s no project in there.');
  for (const [path, data] of await unpack(await openZip(found))) files.set(path, data);

  for (const path of fixes.leaveOut ?? []) {
    if (!files.has(path) || path === place || path.endsWith('.java')) return stop('We can’t leave out ' + path);
    files.delete(path);
    result.changes.push('Left out ' + plain(path, 150));
  }
  if (java) for (const path of files.keys()) if (packed.test(path)) {
    // Only when nothing mentions it. Otherwise the mod may need it.
    if ([...files].some(([other, data]) => other !== path && /\.(java|ya?ml|json|properties|txt)$/i.test(other) && text(data).includes(last(path).replace(/\.\w+$/, ''))))
      return stop('The mod uses a packed file: ' + path);
    files.delete(path);
  }

  // Every other file has to be one they sent.
  const known = new Map<string, string>();
  for (const [path, data] of before) known.set(await hash(data), path);
  const kept = new Set<string>();
  const moved: string[] = [];
  for (const [path, data] of files) {
    if (path === place) continue;
    const from = known.get(await hash(data));
    if (from === undefined) return stop('This file isn’t one they sent: ' + path);
    kept.add(from);
    if (before.has(path) && await hash(before.get(path)!) === await hash(data)) kept.add(path);
    else moved.push(from + ' → ' + path);
  }
  const dropped = [...before.keys()].filter(path => !kept.has(path) && path !== theirs && !moved.some(each => each.startsWith(path + ' → ')));
  // The same folder taken off the front of every file isn't worth a list.
  const shift = moved.length ? moved[0].split(' → ') : undefined;
  const folder = shift?.[0].endsWith(shift[1]) ? shift[0].slice(0, -shift[1].length) : undefined;
  if (folder && moved.every(each => each === folder + each.split(' → ')[1] + ' → ' + each.split(' → ')[1])) {
    result.changes.push('Took the mod out of the folder ' + plain(folder.replace(/\/$/, ''), 120));
    moved.length = 0;
  }
  const some = (list: string[]) => list.slice(0, 3).map(each => plain(last(each), 40)).join(', ') + (list.length > 3 ? ' and ' + (list.length - 3) + ' more' : '');
  if (moved.length) result.changes.push('Moved ' + some(moved.map(each => each.split(' → ')[1])) + ' to where OpenGGF looks');
  if (dropped.length) result.changes.push('Left out files the mod doesn’t use: ' + some(dropped));

  const { manifest } = mod;
  const after = parseManifest(fixed.bytes, java);
  if (java) {
    const now: JavaGame[] = after.type === 'standalone' ? ['own'] : after.baseGame === 'any' ? row.games!.includes('own')
      ? Object.keys(games).filter(key => key !== 'scd') as JavaGame[] : row.games! : [after.baseGame as JavaGame];
    if (now.join() !== row.games!.join()) result.listing.games = now;
  } else {
    result.art = manifest.art;
    if (after.baseGame !== row.baseGame) result.listing.baseGame = after.baseGame;
    if (mod.kind !== row.kind) result.listing.kind = mod.kind;
    result.convert = manifest.art.some(path => !files.has(path)) && [...files.keys()].some(path => path.startsWith('src/main/mod/'));
    if (result.convert) result.changes.push('Converted the pictures with the creator kit');
    if (manifest.art.some(path => !files.has(path)) && !result.convert) return stop('A picture is missing: ' + manifest.art.find(path => !files.has(path)));
  }
  if (after.id !== row.mod) result.listing.mod = after.id;
  if (after.version !== row.version) result.listing.version = after.version;
  if (versionProblem(after.version)) return stop('The version still isn’t right.');
  for (const [key, value] of Object.entries(result.listing)) result.changes.push('Set the ' + (key === 'mod' ? 'ID' : key) + ' in the listing to ' + value);
  if (!result.changes.length) return stop('We found nothing to fix.');

  const diff = [...fixed.changes.length ? ['--- openggf-mod.yaml as sent', '+++ openggf-mod.yaml', ...lineDiff(text(original), text(fixed.bytes))] : [],
    ...moved.length ? ['Moved:', ...moved.map(each => '  ' + each)] : [], ...dropped.length ? ['Left out:', ...dropped.map(each => '  ' + each)] : [],
    'Every other file is exactly as they sent it.'];
  // Newlines and tabs are all a reviewer's page needs to show it.
  result.diff = diff.join('\n').replace(/[^\P{C}\n\t]/gu, '?').slice(0, 120 * 1024);
  result.changes = [...new Set(result.changes)].map(each => plain(each, 200)).slice(0, 20);
  result.file = await makeZip(files);
  return result;
}
