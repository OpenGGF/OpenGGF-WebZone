// Reads one submitted JAR and its source zip and lists facts for the reviewer.
// Never treat the list as a safety check: it can't follow what code does.
import { Rejected, readArchive } from './archive.mjs';
import { readClass } from './class-file.mjs';
import { readAuthors, readManifest } from './manifest.mjs';

const manifestPath = 'META-INF/openggf-mod.yaml';
// Names and text come from the submission. Keep them short, printable and inert.
const plain = (value, limit = 120) => value.slice(0, limit).replace(/[^\x20-\x7e]|["\\]/g, '?').trim() || '?';
const dotted = name => name.replaceAll('/', '.');

// Class name patterns first, then single members of classes that are otherwise harmless.
const types = {
  network: /^(java\/net\/(?!(URI|URISyntaxException|URLEncoder|URLDecoder|URLClassLoader)$)|javax\/net\/|java\/rmi\/|javax\/naming\/|(com\/)?(sun\/net|jdk\/httpserver)\/|java\/nio\/channels\/((Asynchronous)?(Server)?SocketChannel|DatagramChannel|MulticastChannel|Pipe|Selector)$)/,
  files: /^(java\/io\/(File|FileInputStream|FileOutputStream|FileReader|FileWriter|RandomAccessFile|FileDescriptor)$|java\/nio\/file\/|java\/nio\/channels\/(Asynchronous)?FileChannel|java\/util\/(zip\/ZipFile|jar\/JarFile)$|java\/util\/logging\/FileHandler$|javax\/imageio\/stream\/File|javax\/swing\/JFileChooser)/,
  processes: /^(java\/lang\/Process|java\/awt\/(Desktop|Robot)$)/,
  reflection: /^(java\/lang\/reflect\/|java\/lang\/(ClassLoader|ModuleLayer|Module)$|java\/net\/URLClassLoader$|java\/security\/SecureClassLoader$|java\/util\/ServiceLoader|sun\/|jdk\/internal\/|java\/lang\/instrument\/|java\/lang\/classfile\/|javax\/(script|tools|management)\/|java\/io\/ObjectInputStream$|java\/beans\/XMLDecoder$|com\/sun\/tools\/|com\/sun\/jdi\/)/,
  native: /^(java\/lang\/foreign\/|com\/sun\/jna\/|jnr\/|org\/lwjgl\/)/,
  threads: /^(java\/lang\/(Thread|ThreadGroup|Thread\$Builder.*)$|java\/util\/Timer(Task)?$|java\/util\/concurrent\/(Executor.*|.*Executor|.*ExecutorService|ForkJoin.*|CompletableFuture|StructuredTaskScope.*|SubmissionPublisher)$|javax\/swing\/(Timer|SwingWorker)$)/,
};
const members = [
  ['network', /^java\/awt\/Toolkit$/, /^(getImage|createImage)$/],
  ['files', /^java\/io\/Print(Stream|Writer)$|^java\/util\/(Formatter|Scanner)$/, /^<init>$/, /^\(Ljava\/(io\/File;|nio\/file\/Path;)/],
  ['files', /^java\/io\/Print(Stream|Writer)$|^java\/util\/Formatter$/, /^<init>$/, /^\(Ljava\/lang\/String;/],
  ['files', /^java\/lang\/Class(Loader)?$/, /^getResource(s)?$/],
  ['processes', /^java\/lang\/Runtime$/, /^exec$/],
  ['reflection', /^java\/lang\/Class$/, /^(forName|newInstance|getClassLoader|getModule|get(Declared)?(Method|Field|Constructor|Class)(e?s)?)$/],
  ['reflection', /^java\/lang\/Thread$/, /ContextClassLoader$/],
  ['reflection', /^java\/lang\/invoke\/MethodHandles$/, /^(lookup|privateLookupIn|publicLookup)$/],
  ['reflection', /^java\/lang\/invoke\/MethodHandles\$Lookup$/, /./],
  ['native', /^java\/lang\/(System|Runtime)$/, /^load(Library)?$/],
  ['threads', /^java\/util\//, /^parallel/],
  ['threads', /^java\/lang\/Runtime$/, /^addShutdownHook$/],
  ['exit', /^java\/lang\/System$/, /^exit$/],
  ['exit', /^java\/lang\/Runtime$/, /^(exit|halt)$/],
  ['system', /^java\/lang\/System$/, /^(getenv|getProperty|getProperties|setProperty|setProperties|clearProperty|setOut|setErr|setIn|setSecurityManager)$/],
];

// Names a mod can only mean as files in its own package. A name put together
// while the mod runs can't be read, so it isn't here. Neither is anything we'd
// have to guess at.
const packed = /^(art|audio|levels)\/[\w /-]+(\.[\w-]+)*\.(ggfs|ggfp|png|wav|ogg|json)$/;
const asset = name => name.length <= 200 && packed.test(name) && !name.includes('//');
export const askedByClass = ({ constants }) => constants.filter(asset);
function askedBySource(java) {
  const asked = new Set();
  for (const data of java.values()) {
    const text = data.toString('utf8');
    for (const { 0: all, 1: name, index } of text.matchAll(/"""[\s\S]*?(?:"""|$)|"((?:\\.|[^"\\\n])*)"|'(?:\\.|[^'\\\n])+'|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*/g))
      // Half of a longer name isn't a name.
      if (name && asset(name) && !/\+\s*$/.test(text.slice(Math.max(0, index - 40), index)) && !/^\s*\+/.test(text.slice(index + all.length, index + all.length + 40))) asked.add(name);
  }
  return asked;
}

// What the creator kit's own commands make from src/main/mod: `hero.png` with
// `hero-sheet.yaml` becomes `art/hero.ggfp`, or `art/hero.ggfs` for anything
// that isn't a playable character. `level-source` is one level. The names come
// from a submission, so anything but plain letters and numbers waits for a person.
const maxSheets = 32;
const low = name => name.toLowerCase();
export function conversions(assets, asked = new Set(), ready = new Set()) {
  const make = [];
  const possible = new Set();
  const skipped = [];
  const have = new Set([...ready].map(low));
  let sheets = 0;
  for (const file of [...assets.keys()].sort()) {
    const name = file.match(/^([^/]+)\.png$/)?.[1];
    const sheet = name && assets.get(name + '-sheet.yaml');
    if (!sheet) continue;
    const out = 'art/' + name;
    if (!/^\w[\w .-]{0,99}$/.test(name) || /\.\.|[ .]$/.test(name) || ++sheets > maxSheets) {
      if (!have.has(low(out) + '.ggfs') && !have.has(low(out) + '.ggfp')) skipped.push(out);
      continue;
    }
    // Only a character's sheet has to name its animations.
    const playable = /(^|[{,])[ \t]*["']?animations["']?[ \t]*:/m.test(sheet.toString('utf8'));
    const can = ['.ggfs', ...(playable ? ['.ggfp'] : [])].map(type => out + type);
    // Spelt as the code spells it, as only the capitals can differ.
    const wanted = can.flatMap(one => [...asked].find(each => low(each) === low(one)) ?? []);
    for (const each of [...can, ...wanted]) possible.add(each);
    // The starters' two names are always made again. Otherwise a finished file is the one the creator tested.
    for (const each of wanted.length ? wanted : [name === 'sample' ? can[0] : can.at(-1)])
      if (!have.has(low(each)) || name === 'sample' || name === 'runner') make.push({ file, sheet: name + '-sheet.yaml', out: each });
  }
  if ([...assets.keys()].some(name => name.startsWith('level-source/'))) {
    const levels = [...asked].filter(name => /^levels\/[^.]+\/level\.json$/.test(name) && !ready.has(name));
    // One level and one name for it. Otherwise it's the starter's name.
    const out = levels.length === 1 ? levels[0].slice(0, -'/level.json'.length) : 'levels/sample';
    make.push({ file: 'level-source', out });
    possible.add(out + '/level.json');
  }
  return { make, possible, skipped };
}

// `row` is a submission or an exported listing.
export function matchesListing(row, { id, version, type, baseGame }) {
  if (id !== row.mod || version !== row.version) return false;
  if (type === 'standalone') return row.games.join() === 'own';
  return !row.games.includes('own') && (baseGame === 'any' || row.games.join() === baseGame);
}

// The same questions asked of the source text, for a mod that came without a
// JAR. Our own build lists the real references later.
const words = [
  ['exit', /\bSystem\s*\.\s*exit\s*\(|\bhalt\s*\(/], ['processes', /\bRuntime\s*\.\s*getRuntime\b|\bProcessBuilder\b/],
  ['system', /\bSystem\s*\.\s*(getenv|getProperty|getProperties|setProperty|setOut|setErr)\b/],
  ['reflection', /\bClass\s*\.\s*forName\b|\bgetDeclared\w+\s*\(|\bsetAccessible\b|\bClassLoader\b/],
  ['native', /\bSystem\s*\.\s*load(Library)?\b|\bnative\s+[\w<>[\]]+\s+\w+\s*\(/], ['threads', /\bnew\s+Thread\b|\bThread\s*\.\s*(ofVirtual|ofPlatform|startVirtualThread)\b/],
  ['files', /\bgetResource(s)?\s*\(/],
];
function readText(java, note, addresses) {
  for (const [name, data] of java) {
    const where = name.replace(/\.java$/, '');
    const text = data.toString('utf8');
    for (const [, value] of text.matchAll(/"(https?:\/\/[^"\s]{1,200})/g)) if (addresses.size < 12) addresses.add(plain(value));
    // Text goes as well as comments, or a // inside it would hide the rest of the line.
    const code = text.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
    for (const [value] of new Set(code.match(/\b(javax?|com\.sun|sun|jdk|org\.lwjgl)(\.\w+)+(\.\*)?/g) ?? []).entries()) {
      // An import of a whole package counts as the part of it that matters.
      const type = value.replaceAll('.', '/').replace(/^java\/net\/\*$/, 'java/net/Socket').replace(/^java\/io\/\*$/, 'java/io/File');
      for (const [key, pattern] of Object.entries(types)) if (pattern.test(type)) note(key, value, where);
    }
    for (const [key, pattern] of words) if (pattern.test(code)) note(key, code.match(pattern)[0].replace(/\s+/g, ' '), where);
  }
}

// `added` names the files our own build will add to what is in this JAR.
export function inspect(jar, source, added = ours) {
  const used = {};
  const note = (key, what, where) => {
    const use = used[key] ??= { count: 0, seen: new Set() };
    use.count++;
    if (use.seen.size < 8) use.seen.add(plain(dotted(what) + ' in ' + dotted(where)));
  };
  const nativeFiles = new Set();
  const addresses = new Set();
  const packages = new Map();
  const classes = [];
  const asked = new Set();
  let manifest;
  let javaVersion = 0;
  const jarFiles = readArchive(jar, 'jar').files;
  for (const file of jarFiles) {
    const { data, native } = file.read();
    if (native || /\.(so|dll|dylib|jnilib|exe)$/i.test(file.name)) nativeFiles.add(plain('JAR: ' + file.name));
    if (file.name === manifestPath) manifest = readManifest(data, 'jar');
    if (!file.name.endsWith('.class')) continue;
    let parsed;
    try {
      parsed = readClass(data);
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) throw new Rejected('jar', 'Malformed class file');
      throw error;
    }
    // Rejects a class that names itself something else, and versioned copies
    // that only some Java releases would load.
    if (parsed.name + '.class' !== file.name) throw new Rejected('jar', 'A class does not match its file name');
    classes.push(parsed.name);
    javaVersion = Math.max(javaVersion, parsed.major - 44);
    const folder = dotted(parsed.name.replace(/\/?[^/]*$/, '')) || '(no package)';
    packages.set(folder, (packages.get(folder) ?? 0) + 1);
    for (const type of new Set(parsed.types))
      for (const [key, pattern] of Object.entries(types)) if (pattern.test(type)) note(key, type, parsed.name);
    for (const { owner, name, descriptor } of parsed.members)
      for (const [key, who, what, how] of members)
        if (who.test(owner) && what.test(name) && (!how || how.test(descriptor))) note(key, owner + '.' + name, parsed.name);
    for (const name of parsed.natives) note('native', 'native method ' + name, parsed.name);
    for (const value of parsed.strings) if (addresses.size < 12) addresses.add(plain(value));
    for (const name of askedByClass(parsed)) asked.add(name);
  }
  if (!manifest) throw new Rejected('jar', 'No manifest');
  if (!classes.length) throw new Rejected('data', 'No Java code');
  if (!manifest.entrypoint) throw new Rejected('jar', 'No entrypoint');

  const project = readSource(source);
  // We publish the source's build, so the JAR's manifest can't promise something else.
  if (Object.keys(manifest).some(key => project.manifest[key] !== manifest[key]))
    throw new Rejected('identity', 'The JAR and source have different manifests');
  for (const name of project.native) nativeFiles.add(plain('Source: ' + name));
  // A second top-level class in one file is normal Java, so this is only a hint.
  const noSource = classes.filter(name => !name.includes('$') && !/(^|\/)(package|module)-info$/.test(name) &&
    !project.java.has(name + '.java'));
  const list = values => [...values].slice(0, 12);
  const have = new Set([...jarFiles.map(f => f.name), ...added(project, asked)]);
  return {
    identity: { id: manifest.id, version: manifest.version, type: manifest.type, baseGame: manifest.baseGame }, authors: project.authors,
    facts: {
      name: plain(manifest.name), api: plain(manifest.api, 100), type: plain(manifest.type, 20),
      baseGame: manifest.baseGame && plain(manifest.baseGame, 20), entrypoint: plain(manifest.entrypoint),
      classes: classes.length, javaVersion,
      packages: list([...packages].sort((a, b) => b[1] - a[1]).map(([name, n]) => plain(name + ' (' + n + ')'))),
      uses: Object.fromEntries(Object.entries(used).map(([key, use]) => [key, { count: use.count, examples: [...use.seen] }])),
      addresses: list(addresses), nativeFiles: list(nativeFiles), noSource: list(noSource.map(n => plain(dotted(n)))),
      notRun: list(project.scripts.map(n => plain(n))),
      jarFiles: jarFiles.length, sourceFiles: project.files, javaFiles: project.java.size, ...unmet(asked, have),
    },
  };
}

// Only there when something is missing. A hint for us, never a reason to refuse.
function unmet(asked, have) {
  const names = [...asked].filter(name => !have.has(name)).sort().slice(0, 12).map(name => plain(name));
  return names.length ? { missing: names } : {};
}
const ours = (project, asked) => {
  const ready = new Set(project.resources.keys());
  return [...ready, ...conversions(project.assets, asked, ready).possible];
};

// For the checker. We build and publish from the source, so a JAR that is
// missing, broken or from another build is no reason to send a mod back.
export function inspectSource(jar, source) {
  const project = readSource(source);
  // The game refuses a manifest without these. Our build would find that out only after the check.
  const text = project.resources.get(manifestPath).toString('utf8');
  const missing = ['formatVersion', 'authors', 'description', 'dependencies', 'audioOverrides', 'artOverrides']
    .filter(key => !new RegExp('^' + key + ':', 'm').test(text.replace(/^\ufeff/, '')));
  if (missing.length) throw new Rejected('source', 'openggf-mod.yaml: ' + missing.join(', ') + (missing[1] ? ' are' : ' is') + ' missing');
  if (jar) try { return inspect(jar, source); } catch (error) {
    if (!(error instanceof Rejected)) throw error;
  }
  const { manifest } = project;
  if (!manifest.entrypoint) throw new Rejected('source', 'openggf-mod.yaml: entrypoint is missing');
  const used = {};
  const addresses = new Set();
  readText(project.java, (key, what, where) => {
    const use = used[key] ??= { count: 0, seen: new Set() };
    use.count++;
    if (use.seen.size < 8) use.seen.add(plain(what + ' in ' + dotted(where)));
  }, addresses);
  const asked = askedBySource(project.java);
  const packages = new Map();
  for (const name of project.java.keys()) {
    const folder = dotted(name.replace(/\/?[^/]*$/, '')) || '(no package)';
    packages.set(folder, (packages.get(folder) ?? 0) + 1);
  }
  return {
    identity: { id: manifest.id, version: manifest.version, type: manifest.type, baseGame: manifest.baseGame }, authors: project.authors,
    facts: {
      name: plain(manifest.name), api: plain(manifest.api, 100), type: manifest.type, baseGame: manifest.baseGame,
      entrypoint: plain(manifest.entrypoint), classes: 0, javaVersion: 25,
      packages: [...packages].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([name, n]) => plain(name + ' (' + n + ')')),
      uses: Object.fromEntries(Object.entries(used).map(([key, use]) => [key, { count: use.count, examples: [...use.seen] }])),
      addresses: [...addresses], nativeFiles: project.native.slice(0, 12).map(name => plain('Source: ' + name)), noSource: [],
      notRun: project.scripts.slice(0, 12).map(name => plain(name)),
      jarFiles: 0, sourceFiles: project.files, javaFiles: project.java.size, basis: 'source',
      ...unmet(asked, new Set(ours(project, asked))),
    },
  };
}

// Who a finished pack says made it. The kit checks everything else.
export function packAuthors(jar) {
  try {
    const manifest = readArchive(jar, 'jar').files.find(file => file.name === manifestPath);
    return manifest ? readAuthors(manifest.read().data) : null;
  } catch (error) {
    if (error instanceof Rejected) return null;
    throw error;
  }
}

// Finds one project in the source zip, at the top level or inside one folder as
// GitHub writes it. Only three folders are ever used by our build.
export function readSource(source) {
  const fail = message => { throw new Rejected('source', message); };
  const { files } = readArchive(source, 'source');
  const marker = 'src/main/resources/' + manifestPath;
  const roots = files.map(f => f.name).filter(n => n === marker || (n.endsWith('/' + marker) && n.split('/').length === 6));
  if (roots.length !== 1) fail(roots.length ? 'More than one project: ' + roots.join(', ') : 'No ' + marker);
  const root = roots[0].slice(0, -marker.length);
  const project = { java: new Map(), resources: new Map(), assets: new Map(), scripts: [], native: [], files: files.length };
  for (const file of files) {
    const { data, native } = file.read();
    if (file.name.endsWith('.class')) fail('Compiled code in the source: ' + file.name);
    if (native || /\.(so|dll|dylib|jnilib|exe)$/i.test(file.name)) project.native.push(file.name);
    const name = file.name.startsWith(root) ? file.name.slice(root.length) : null;
    if (name?.startsWith('src/main/java/') && name.endsWith('.java')) {
      if (!/^[\p{L}\p{M}\p{N}_$./-]+$/u.test(name)) fail('Use letters and numbers in Java file names: ' + name);
      project.java.set(name.slice('src/main/java/'.length), data);
    } else if (name?.startsWith('src/main/resources/')) project.resources.set(name.slice('src/main/resources/'.length), data);
    else if (name?.startsWith('src/main/mod/')) project.assets.set(name.slice('src/main/mod/'.length), data);
    else if (/(^|\/)(pom\.xml|build\.xml|makefile|gradlew|mvnw|package\.json|[^/]+\.(gradle|kts|py|sh|bat|cmd|ps1|js|mjs|rb))$/i.test(file.name))
      project.scripts.push(file.name);
  }
  if (!project.java.size) fail('No Java source');
  project.manifest = readManifest(project.resources.get(manifestPath), 'source');
  project.authors = readAuthors(project.resources.get(manifestPath));
  return project;
}
