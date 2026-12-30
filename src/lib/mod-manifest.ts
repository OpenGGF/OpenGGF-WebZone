// Reads openggf-mod.yaml in the creator's own browser, so nobody has to type it
// again. The checker reads the file itself and decides.
import { FAILSAFE_SCHEMA, load, YAMLException } from 'js-yaml';
import { readManifest } from '../../scripts/java/manifest.mjs';
import { games } from './mod-catalogue';
import { idPattern, versionProblem } from './mod-submission';

export const manifestPath = 'META-INF/openggf-mod.yaml';

const single = ['id', 'version', 'name', 'description', 'type', 'baseGame', 'engineApiRange', 'entrypoint', 'campaign'] as const;
export interface Manifest extends Partial<Record<typeof single[number], string>> {
  authors: string[]; art: string[]; music: boolean;
  /** What to change, in words. Empty when the file is ready. */
  problems: string[];
}

// The game refuses a file without these, or with a setting it doesn't know.
const empty = { formatVersion: '1', dependencies: '[]', audioOverrides: '{}', artOverrides: '{}' };
export const settings = [...Object.keys(empty), ...single, 'authors', 'insertAfter', 'patternWindows', 'composition'];

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const list = (value: unknown) => value && typeof value === 'object' ? Object.values(value).map(text).filter(Boolean) : [];
const quote = (value?: string) => '“' + (value ?? '').slice(0, 60) + '”';

/** The same word with other capitals or marks, or with one letter wrong. */
export function near(a: string, b: string) {
  const [x, y] = [a, b].map(word => word.toLowerCase().replace(/[^a-z0-9]/g, ''));
  let start = 0;
  while (start < x.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < Math.min(x.length, y.length) - start && x.at(-1 - end) === y.at(-1 - end)) end++;
  const [left, right] = [x.slice(start, x.length - end), y.slice(start, y.length - end)];
  return x.length > 3 && (left.length < 2 && right.length < 2 || left === [...right].reverse().join('') && left.length === 2) || x === y;
}

function tree(source: string) {
  const root = load(source, { schema: FAILSAFE_SCHEMA });
  return root && typeof root === 'object' && !Array.isArray(root) ? root as Record<string, unknown> : {};
}

/** The listing we can make from a manifest, even one we still have to fix. */
export function likely({ id, name = '', version = '', type, baseGame }: Manifest, java: boolean) {
  const plain = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  const numbers = version.match(/\d{1,9}/g)?.slice(0, 3).map(Number) ?? [1];
  const said = (baseGame ?? '').toLowerCase().replace(/[^a-z0-9&]/g, '');
  const game = Object.keys(games).find(key => key === said) ?? (/^(sonic|s)?3(&?k|(&|and)knuckles)?$/.test(said) ? 's3k'
    : /^(sonic|s)?cd$/.test(said) ? 'scd' : said.match(/^(?:sonic|s)?([12])$/)?.[1].replace(/^/, 's'));
  return {
    mod: (id && idPattern.test(id) && id !== 'openggf' ? id : plain(id ?? '') || plain(name)) || undefined,
    version: versionProblem(version) ? [0, 1, 2].map(i => numbers[i] ?? 0).join('.') : version,
    game: type === 'standalone' && java ? 'own' : java && (said === 'any' || said === 'all') ? 'any' : game,
  };
}

export function parseManifest(bytes: Uint8Array, java: boolean): Manifest {
  const source = new TextDecoder().decode(bytes).replace(/^\ufeff/, '');
  const lines = source.split(/\r\n?|\n/);
  const result: Manifest = { authors: [], art: [], music: false, problems: [] };
  const say = (field: string, message: string) => {
    const line = lines.findIndex(l => l.startsWith(field + ':')) + 1;
    result.problems.push((line ? 'Line ' + line + ': ' : '') + message);
  };
  let root: Record<string, unknown> = {};
  try {
    root = tree(source);
  } catch (error) {
    const line = error instanceof YAMLException ? error.mark?.line : undefined;
    result.problems.push((line === undefined ? '' : 'Line ' + (line + 1) + ': ') + 'we can’t read this line. ' +
      'Check for a missing quote mark, a missing space after a colon, or tabs instead of spaces.');
    // The plain lines are still worth having.
    for (const each of lines) {
      const [, key, value] = each.match(/^([A-Za-z]+):[ \t]+["']?([^"'#]+)/) ?? [];
      if (key) root[key] ??= value;
    }
  }
  for (const key of single) if (text(root[key])) result[key] = text(root[key]);
  result.authors = Array.isArray(root.authors) ? list(root.authors) : [text(root.authors)].filter(Boolean);
  result.art = list(root.artOverrides);
  result.music = list(root.audioOverrides).length > 0;
  if (result.problems.length) return result;

  const { id, version, type, baseGame } = result;
  if (!id) say('id', 'add an id, such as id: my-mod');
  else if (!idPattern.test(id) || id === 'openggf')
    say('id', 'id is ' + quote(id) + '. Use only lower-case letters, numbers and hyphens, like my-mod.');
  const wrong = versionProblem(version);
  if (wrong) say('version', version ? 'version is ' + quote(version) + '. ' + wrong : 'add a version, such as version: 1.0.0');
  for (const key of ['name', 'description', 'engineApiRange'] as const) if (!result[key]) say(key, 'add a line for ' + key + ':');
  if (!result.authors.length) say('authors', 'add who made it, such as authors: [Your Name]');
  const choices = Object.keys(games);
  if (type !== 'patch' && type !== 'standalone')
    say('type', 'type is ' + quote(type) + '. Use patch for a mod of a Sonic game, or standalone for a game of its own.');
  else if (type === 'standalone' && baseGame) say('baseGame', 'a standalone game doesn’t use baseGame. Take this line out.');
  else if (type === 'patch' && !(choices.includes(baseGame ?? '') || (java && baseGame === 'any')))
    say('baseGame', 'baseGame is ' + quote(baseGame) + '. Use ' + choices.join(', ').replace(/, (\w+)$/, ' or $1') +
      (java ? ', or any if it works with every game.' : '. A pack without code is for one game.'));
  for (const [key, value] of Object.entries(empty))
    if (key === 'formatVersion' ? text(root[key]) !== value : !root[key] || typeof root[key] !== 'object') say(key, 'write this line as ' + key + ': ' + value);
  for (const key of Object.keys(root)) if (!settings.includes(key)) {
    const meant = settings.find(each => !(each in root) && near(each, key));
    say(key, 'OpenGGF doesn’t know the setting ' + quote(key) + '. ' + (meant ? 'Did you mean ' + meant + '?' : 'Take this line out.'));
  }
  if (java && !result.entrypoint) say('entrypoint', 'add an entrypoint, the full name of your main class');
  if (java && !result.problems.length) {
    // The same strict reader as the checker, which also refuses some valid YAML.
    try { readManifest(bytes, ''); } catch (error) {
      result.problems.push((error as Error).message.replace(/^openggf-mod\.yaml: (line (\d+), )?/, (_, line, n) => line ? 'Line ' + n + ': ' : ''));
    }
  }
  return result;
}
