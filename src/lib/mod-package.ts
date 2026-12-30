// Finds the mod in whatever a creator picked: a JAR, a zip made any way, a
// folder, or a JAR and a project together. Keeps only what we use, so build
// output and private files never leave their computer. The checker trusts none
// of this and applies its own rules to every upload.
import { FAILSAFE_SCHEMA, load } from 'js-yaml';
import { maxSource, type JavaGame } from './java-submission';
import { games, kinds } from './mod-catalogue';
import { likely, manifestPath, parseManifest, type Manifest } from './mod-manifest';
import { maxPack } from './mod-submission';
import { makeZip, maxExpanded, openZip, Problem, tidyPath, type Item } from './zip';

export { Problem } from './zip';
export interface Input { path: string; file: File }
/** One mod we found. `build` reads the rest of it. */
export interface Found { name: string; where: string; manifest?: string; build(): Promise<Mod> }
export interface Mod {
  manifest: Manifest; kind: keyof typeof kinds | 'JAVA'; games: JavaGame[];
  /** The data pack itself, or a Java mod's own JAR if we have it. Reviewers only compare that one. */
  jar?: Blob; source?: Blob;
  /** How a JAR of this mod differs from the project it came with. */
  jarDiffers?: string;
  /** Java code arrived with no source, so there's nothing to review or build. */
  needsSource: boolean;
  /** Why there's nothing here to publish, whoever fixes the packaging. */
  empty?: string;
  /** Worth telling the creator. Build output isn't. */
  leftOut: string[];
}
interface Box { label: string; items: Item[]; file?: File }

const manifestFile = /^(.*?)META-INF\/openggf-mod\.ya?ml$/i;
const resourceRoot = /^(|.*\/)src\/main\/resources\/$/;
const builtFolders = new Set(['build', 'target', 'out', 'bin', 'dist', 'node_modules', '__macosx', '__pycache__', 'venv']);
const clutter = /(^|\/)(\.[^/]*|__MACOSX\/.*|thumbs\.db|desktop\.ini|ggfmod\.local\.json|[^/]*(~|\.(class|swp|bak|tmp)))$/i;
const clutterFolder = /(^|\/)(\.[^/]+|__MACOSX)\//i;
const packed = /\.(zip|jar|war|ear|aar|apk|dex|7z|rar|tar|tgz|gz|bz2|xz|zst|lz4|lzma|cab|iso|jmod|whl|bk2)$/i;
const gameFile = /\.(gen|smd|sms|chd|cue|rom)$/i;
const testFolder = /(^|\/)(test|tests|testFixtures|androidTest)\//i;
// Helps a reviewer read a project. The build never uses these.
const notes = /^((licen[cs]e|copying|notice|credits|authors|readme|changelog)[^/]*|pom\.xml|[^/]+\.(gradle|kts|py))$/i;
const maxNote = 256 * 1024;

const compared = ['id', 'version', 'type', 'baseGame', 'engineApiRange', 'entrypoint', 'name'] as const;

const mebibytes = (bytes: number) => Math.ceil(bytes / 1024 ** 2) + ' MiB';
const last = (path: string) => path.split('/').pop()!;
const nothing = 'We couldn’t find an OpenGGF mod in there. ';

// Folder names such as `build` only mean build output outside a source folder.
function isBuilt(path: string) {
  const before = path.split(/(^|\/)src\//)[0];
  return before.split('/').slice(0, path === before ? -1 : undefined)
    .some(part => builtFolders.has(part.toLowerCase()) || (part.startsWith('.') && part.length > 1));
}
const isClutter = (path: string) => clutter.test(path) || clutterFolder.test(path);
const holdsRom = (path: string, data: Uint8Array) => gameFile.test(path) ||
  (data.length >= 128 * 1024 && String.fromCharCode(...data.subarray(0x100, 0x104)) === 'SEGA');

function under(folder: string) {
  return (item: Item) => item.path.startsWith(folder);
}

async function boxes(inputs: Input[]) {
  const loose: Item[] = [];
  const result: Box[] = [];
  const shots: File[] = [];
  for (const { path, file } of inputs) {
    const item: Item = { path: tidyPath(path), size: file.size, bytes: async () => new Uint8Array(await file.arrayBuffer()) };
    if (path.includes('/')) { loose.push(item); continue; }
    if (/^image\//.test(file.type)) { shots.push(file); continue; }
    const magic = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (magic[0] === 0x50 && magic[1] === 0x4b) {
      result.push({ label: file.name, items: await openZip(file), file });
    } else if (/\.(rar|7z|tar|tgz|gz|xz|bz2)$/i.test(file.name)) {
      throw new Problem('We can’t open ' + file.name + '. Choose the folder itself, or save it as a .zip.');
    } else if (/\.(zip|jar)$/i.test(file.name)) {
      throw new Problem(file.name + ' is damaged or only partly saved. Make it again, or choose the folder itself.');
    } else loose.push(item);
  }
  if (loose.length) result.unshift({ label: loose[0].path.split('/')[0], items: loose });
  return { boxes: result, shots };
}

interface Place { box: Box; manifest?: Item; resources: string; root: string; project: boolean }

function places(box: Box): Place[] {
  const all = box.items.flatMap(manifest => {
    const folder = manifest.path.match(manifestFile)?.[1];
    if (folder === undefined || isClutter(manifest.path)) return [];
    const root = folder.match(resourceRoot)?.[1];
    return [{ box, manifest, resources: folder, root: root ?? folder, project: root !== undefined }];
  });
  // A copy in build output only counts when it's all there is.
  const written = all.filter(place => !isBuilt(place.manifest.path));
  const list = written.length ? written : all;
  // Lessons and samples inside a project aren't the mod.
  return list.filter(place => !list.some(other => other !== place && other.root !== place.root && place.root.startsWith(other.root)));
}

const javaFiles = (items: Item[]) => items.filter(({ path }) => path.endsWith('.java') && !isBuilt(path) && !isClutter(path));

// Look beside the manifest first, then in the folders around it.
function widen(place: Place): Place {
  if (place.project || place.box.items.some(item => under(place.root)(item) && item.path.endsWith('.class'))) return place;
  for (let root = place.root; ; root = root.replace(/[^/]*\/$/, '')) {
    if (javaFiles(place.box.items.filter(under(root))).length) return { ...place, root };
    if (!root) return place;
  }
}

async function nested(box: Box) {
  const result: Box[] = [];
  const files = box.items.filter(({ path, size }) => /\.(jar|zip)$/i.test(path) && size <= maxPack * 2 && !isClutter(path) &&
    !/(^|\/)(gradle|\.mvn)\/wrapper\/|-(sources|javadoc)\.jar$/i.test(path));
  for (const item of files.slice(0, 12)) {
    try {
      const file = new File([await item.bytes()], last(item.path));
      result.push({ label: file.name, items: await openZip(file), file });
    } catch { /* A broken file we were never asked to use. */ }
  }
  return result;
}

const packageName = /^\s*package\s+([\p{L}\p{N}_$.]+)\s*;/mu;
function placeJava(path: string, data: Uint8Array) {
  const code = new TextDecoder().decode(data).replace(/\/\*[\s\S]*?\*\//g, '');
  const folder = code.match(packageName)?.[1].replaceAll('.', '/');
  return 'src/main/java/' + (folder ? folder + '/' : '') + last(path);
}

function tooMany(files: Map<string, Uint8Array>) {
  let size = 0;
  for (const data of files.values()) size += data.length;
  if (files.size <= 8192 && size <= maxExpanded) return;
  const largest = [...files].sort((a, b) => b[1].length - a[1].length).slice(0, 3)
    .map(([path, data]) => last(path) + ' (' + mebibytes(data.length) + ')').join(', ');
  return size > maxExpanded
    ? 'This mod is ' + mebibytes(size) + ' unpacked and we can take up to ' + mebibytes(maxExpanded) + '. The biggest files are ' + largest + '.'
    : 'This mod has ' + files.size + ' files and we can take up to 8192.';
}

async function limit(blob: Blob, max: number, what: string) {
  if (blob.size > max) throw new Problem(what + ' is ' + mebibytes(blob.size) + ' and we can take up to ' + mebibytes(max) + '. Ask us on Discord if it can’t be smaller.');
  return blob;
}

// Only what the pack names is ever read by the game.
async function usedBy(manifest: Manifest, files: Map<string, Uint8Array>) {
  const used = new Set([manifestPath, 'LICENSE', 'README.md', ...manifest.art]);
  if (manifest.campaign) return;
  if (manifest.music) {
    const list = files.get('audio/audio-manifest.yaml');
    if (!list) return;
    used.add('audio/audio-manifest.yaml');
    try {
      const { tracks, sfx } = load(new TextDecoder().decode(list), { schema: FAILSAFE_SCHEMA }) as Record<string, { assetPath?: string }[]>;
      for (const each of [...tracks ?? [], ...sfx ?? []]) if (each.assetPath) used.add(each.assetPath);
    } catch { return; }
  }
  return used;
}

async function read(place: Place, companions: Box[], loose: boolean): Promise<Mod> {
  const { box, resources, root, project } = place;
  const inside = box.items.filter(under(root));
  const others = box.items.filter(item => manifestFile.test(item.path) && item.path !== place.manifest?.path && !isBuilt(item.path))
    .map(item => item.path.match(resourceRoot)?.[1] ?? item.path.replace(/(src\/main\/resources\/)?META-INF\/[^/]+$/i, '')).filter(other => other !== root);
  const ours = inside.filter(item => !others.some(other => other.startsWith(root) && under(other)(item)));
  // A project of several modules keeps shared code in the folders beside the mod.
  const parent = root.replace(/[^/]+\/$/, '');
  if (project && root && box.items.some(({ path }) => /^(settings\.gradle(\.kts)?|pom\.xml)$/.test(path.slice(parent.length)) && path.startsWith(parent)))
    ours.push(...box.items.filter(item => under(parent)(item) && !under(root)(item) && !isBuilt(item.path) &&
      /^[^/]+\/src\/main\/(java|resources)\//.test(item.path.slice(parent.length)) && !others.some(other => under(other)(item))));
  const compiled = !project && ours.some(item => item.path.endsWith('.class'));
  const code = javaFiles(ours).filter(item => !testFolder.test(under(root)(item) ? item.path.slice(root.length) : item.path));
  const java = compiled || code.length > 0;
  const written = await place.manifest?.bytes();
  const manifest = parseManifest(written ?? new Uint8Array(), java);
  const leftOut = new Set<string>();
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const add = async (path: string, item: Item) => {
    if (files.has(path)) return;
    const data = await item.bytes();
    if (holdsRom(path, data)) leftOut.add(last(path) + ', because it’s a game file');
    else files.set(path, data);
  };

  const main = root + 'src/main/';
  const content = project ? 'src/main/resources/' : '';
  for (const item of ours.filter(under(resources))) {
    const path = item.path.slice(resources.length);
    if (isClutter(path) || item === place.manifest) continue;
    if (!project && (path.endsWith('.java') || /^META-INF\/(MANIFEST\.MF|maven\/.*|[^/]+\.(SF|RSA|DSA|EC))$/i.test(path) || (java && !compiled && isBuilt(item.path)))) continue;
    await add(content + path, item);
  }
  if (written) files.set(content + manifestPath, written);

  const jars = [...companions, ...await nested({ ...box, items: inside })].filter(other => other !== box);
  let jar: Blob | undefined;
  let jarDiffers: string | undefined;
  for (const other of jars) {
    const item = other.items.find(({ path }) => path === manifestPath);
    if (!item || !other.file || other.items.some(({ path }) => path.endsWith('.class')) !== java) continue;
    const its = parseManifest(await item.bytes(), java);
    if (its.id !== manifest.id) continue;
    const different = compared.filter(key => (its[key] ?? '') !== (manifest[key] ?? ''));
    if (!different.length) jar = other.file;
    else jarDiffers ??= different.map(key => key + ' is “' + (its[key] ?? '').slice(0, 60) + '” in ' + other.label +
      ' and “' + (manifest[key] ?? '').slice(0, 60) + '” in your project').join('. ') + '.';
  }

  if (!java) {
    if (ours.some(item => item.path.endsWith('.kt') && !isBuilt(item.path)))
      throw new Problem('This mod is written in Kotlin. We can only build mods written in Java at the moment.');
    const pack = new Map([...files].map(([path, data]) => [path.slice(content.length), data]));
    for (const [path, data] of [...pack]) {
      const name = /^licen[cs]e(\.\w+)?$/i.test(path) ? 'LICENSE' : /^readme(\.\w+)?$/i.test(path) ? 'README.md' : path;
      if (name === path) continue;
      pack.delete(path);
      if (!pack.has(name)) pack.set(name, data);
    }
    const { game } = likely(manifest, false);
    const forGame = (game ? [game] : []) as JavaGame[];
    const kind = manifest.campaign ? 'CAMPAIGN' : manifest.art.length ? 'RESKIN' : 'MUSIC';
    const missing = manifest.art.filter(path => !pack.has(path));
    const empty = manifest.music || manifest.art.length || manifest.campaign ? undefined
      : 'This pack doesn’t change anything yet. In openggf-mod.yaml, audioOverrides, artOverrides and campaign are all empty.';
    if (missing.length && jar) return { manifest, kind, games: forGame, jar: await limit(jar, maxPack, 'Your pack'), needsSource: false, leftOut: [] };
    if (missing.length) manifest.problems.push(missing[0] + ' isn’t in there. Build the mod with your creator kit, then choose the JAR it makes.');
    if (manifest.music && manifest.art.length)
      manifest.problems.push('this pack changes both music and art. Make one pack for each.');
    const used = await usedBy(manifest, pack);
    if (used) for (const path of pack.keys()) {
      if (used.has(path) || /^i18n\/(source|locales)\/[^/]+\.arb$/.test(path)) continue;
      pack.delete(path);
      leftOut.add(last(path) + ', because the pack doesn’t use it');
    }
    // Pictures that still need converting. We can do that.
    if (missing.length && loose) for (const item of ours.filter(under(root + 'src/main/mod/')))
      if (!isClutter(item.path)) await add(item.path.slice(root.length), item);
    for (const [path, data] of files) if (path.startsWith('src/main/mod/')) pack.set(path, data);
    const big = tooMany(pack);
    if (big) throw new Problem(big);
    // Keep a JAR that needed no tidying exactly as it was built.
    const whole = box.file && !root && !resources && box.items.length === pack.size && box.items.every(item => pack.has(item.path));
    return { manifest, kind, games: forGame, needsSource: false, empty, leftOut: [...leftOut],
      jar: await limit(whole ? box.file! : await makeZip(pack), maxPack, 'Your pack') };
  }

  const { game } = likely(manifest, true);
  const list = game === 'any' ? Object.keys(games).filter(key => key !== 'scd' || __SONIC_CD_OUT__) : game ? [game] : [];
  const result = { manifest, kind: 'JAVA' as const, games: list as JavaGame[], leftOut: [] as string[], needsSource: false };
  if (compiled && !code.length) return { ...result, jar: box.file, needsSource: true };
  if (compiled) for (const path of [...files.keys()]) if (path.endsWith('.class')) files.delete(path);

  const source = new Map([...files].map(([path, data]) => [project ? path : 'src/main/resources/' + path, data]));
  files.clear();
  // Several source folders or modules become one. The main folder wins.
  const first = code.filter(under(main + 'java/'));
  for (const item of first) await add(item.path.slice(root.length), item);
  for (const item of code.filter(each => !first.includes(each) && (!first.length || /(^|\/)src\/[^/]+\/java\//.test(each.path)))) {
    const data = await item.bytes();
    const path = placeJava(item.path, data);
    if (!files.has(path)) files.set(path, data);
  }
  for (const item of ours.filter(({ path }) => project && !isBuilt(path) && !isClutter(path))) {
    const path = under(root)(item) ? item.path.slice(root.length) : item.path;
    const module = path.match(/^.+\/src\/main\/resources\/(.+)$/)?.[1];
    if (path.startsWith('src/main/mod/')) await add(path, item);
    else if (module && !source.has('src/main/resources/' + module) && !manifestFile.test(module)) await add('src/main/resources/' + module, item);
    else if (notes.test(path) && item.size <= maxNote) await add(path, item);
  }
  for (const [path, data] of files) if (!source.has(path)) source.set(path, data);
  const archives = [...source.keys()].filter(path => packed.test(path));
  if (archives.length) manifest.problems.push('there’s a packed file in the mod: ' + archives.slice(0, 3).join(', ') + '. Take it out, or unpack it.');
  const big = tooMany(source);
  if (big) throw new Problem(big);
  if (jar && (jar.size > maxPack || await romInside(jar))) jar = undefined;
  return { ...result, jar, jarDiffers: jar ? undefined : jarDiffers, leftOut: [...leftOut], source: await limit(await makeZip(source), maxSource, 'Your mod') };
}

// The JAR is only for comparison, so leave the whole file out.
async function romInside(jar: Blob) {
  for (const item of await openZip(jar)) if (gameFile.test(item.path) || (item.size >= 128 * 1024 && holdsRom(item.path, await item.bytes()))) return true;
  return false;
}

/** Every mod in the files a creator chose, and any pictures they dropped with them. */
export async function findMods(inputs: Input[], loose = false): Promise<{ mods: Found[]; shots: File[] }> {
  const opened = await boxes(inputs);
  if (!opened.boxes.length) throw new Problem(nothing + 'Choose its project folder, a .zip of it, or the JAR you built.');
  let found = opened.boxes.flatMap(places);
  let companions = opened.boxes;
  if (!found.length) {
    companions = (await Promise.all(opened.boxes.map(nested))).flat();
    found = companions.flatMap(places);
  }
  // `loose` is for when we fix packaging ourselves: a mod only needs its code.
  if (!found.length && loose) for (const box of opened.boxes) {
    const code = javaFiles(box.items);
    const texts = await Promise.all(code.slice(0, 200).map(async item => new TextDecoder().decode(await item.bytes())));
    if (!texts.some(text => /^\s*import\s+(static\s+)?com\.openggf\./m.test(text))) continue;
    const root = code.map(({ path }) => path.match(/^(.*?)src\/main\/java\//)?.[1]).find(path => path !== undefined);
    found.push({ box, resources: root === undefined ? '' : root + 'src/main/resources/', root: root ?? '', project: root !== undefined });
  }
  if (!found.length) {
    const code = opened.boxes.some(box => javaFiles(box.items).length);
    throw new Problem(nothing + (code ? 'There’s Java code, but no ' + manifestPath + ' file to say what the mod is.'
      : 'Choose its project folder, a .zip of it, or the JAR you built.'));
  }
  const named = await Promise.all(found.map(async place => {
    const { id, name } = parseManifest(await place.manifest?.bytes() ?? new Uint8Array(), false);
    return { place: widen(place), id, name: name ?? id ?? 'Unnamed mod' };
  }));
  // A JAR beside its own project isn't a second mod.
  const hasSource = (place: Place) => place.project || javaFiles(place.box.items.filter(under(place.root))).length > 0;
  const mods = named.filter((mod, i) => !named.some((other, j) => i !== j && other.id === mod.id &&
    (hasSource(other.place) && !hasSource(mod.place) || (hasSource(other.place) === hasSource(mod.place) && !other.place.project && j < i))));
  return { shots: opened.shots, mods: mods.map(({ place, name }) => ({ name, manifest: place.manifest?.path,
    where: [place.box.label, place.root.replace(/\/$/, '')].filter(Boolean).join(' › '), build: () => read(place, companions, loose) })) };
}
