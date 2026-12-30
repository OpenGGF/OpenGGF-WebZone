// Reads the manifest in the creator's own browser, to fill in the form and say
// what doesn't match before an upload. The checker reads the files again and
// decides, so anything odd here is left for it: unreadable means no answer.
const manifestPath = 'META-INF/openggf-mod.yaml';
const sourcePath = 'src/main/resources/' + manifestPath;
const maxManifest = 1024 ** 2;
const maxEntries = 20000;

const compared = ['id', 'version', 'type', 'baseGame', 'engineApiRange', 'entrypoint', 'name'] as const;
export type Manifest = Partial<Record<typeof compared[number], string>>;
export interface Contents { names: string[]; manifest?: Manifest }

function entries(view: DataView) {
  let end = view.byteLength - 22;
  const limit = Math.max(0, end - 65535);
  while (end >= limit && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < limit) throw new Error('No directory');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count > maxEntries) throw new Error('Too many entries');
  return Array.from({ length: count }, () => {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Broken directory');
    const [name, extra, comment] = [28, 30, 32].map(offset => view.getUint16(at + offset, true));
    const entry = {
      name: new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + at + 46, name)),
      method: view.getUint16(at + 10, true), packed: view.getUint32(at + 20, true),
      size: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true),
    };
    at += 46 + name + extra + comment;
    return entry;
  });
}

async function text(view: DataView, { method, packed, size, offset }: ReturnType<typeof entries>[number]) {
  if (size > maxManifest || (method && method !== 8)) throw new Error('Unexpected manifest');
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  const bytes = new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset + start, packed);
  if (!method) return new TextDecoder().decode(bytes);
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoder = new TextDecoder();
  let result = '';
  for (let total = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return result + decoder.decode();
    // The listed size is only a claim.
    if ((total += value.length) > maxManifest) throw new Error('Unexpected manifest');
    result += decoder.decode(value, { stream: true });
  }
}

export function parseManifest(source: string): Manifest {
  const manifest: Manifest = {};
  for (const line of source.replace(/^\ufeff/, '').split(/\r\n?|\n/)) {
    const [, key, raw = ''] = line.match(/^([A-Za-z]+):(?:[ \t]+(.*))?$/) ?? [];
    if (!compared.includes(key as keyof Manifest)) continue;
    const value = raw.trim();
    const quoted = value.match(/^'((?:[^']|'')*)'(?:\s+#.*)?$/)?.[1].replaceAll("''", "'") ??
      value.match(/^"([^"\\]*)"(?:\s+#.*)?$/)?.[1];
    manifest[key as keyof Manifest] = quoted ?? value.replace(/\s+#.*$/, '');
  }
  return manifest;
}

export async function readContents(bytes: ArrayBuffer, source = false): Promise<Contents | undefined> {
  try {
    const view = new DataView(bytes);
    const files = entries(view);
    const found = files.filter(({ name }) => source
      ? name === sourcePath || (name.endsWith('/' + sourcePath) && name.split('/').length === 6) : name === manifestPath);
    return { names: files.map(f => f.name), manifest: found.length === 1 ? parseManifest(await text(view, found[0])) : undefined };
  } catch {
    return undefined;
  }
}

// The checker refuses compiled code and packed files anywhere in the source zip.
// A Gradle or Maven project has some even before it is built.
const packed = /\.(class|zip|jar|war|ear|aar|apk|7z|rar|tar|tgz|gz|bz2|xz|zst|lz4|lzma|cab|iso|jmod|whl)$/i;

const show = (value?: string) => value ? '“' + value.slice(0, 80) + '”' : 'nothing';

/** What to fix, or nothing if the files agree with the form or couldn't be read here. */
export function mismatch(form: { mod: string; version: string; games: string[]; java: boolean }, jar?: Contents, source?: Contents) {
  if (!jar) return;
  if (!jar.manifest) return 'That JAR has no META-INF/openggf-mod.yaml. Build it with ggfmod package.';
  const hasCode = jar.names.some(name => name.endsWith('.class'));
  if (hasCode && !form.java) return 'This mod has Java code. Set “Type” to Java mod at the top, then add a zip of its source.';
  if (!hasCode && form.java) return 'This JAR has no Java code. Set “Type” to a music pack, reskin or campaign instead.';
  const { id, version, type, baseGame } = jar.manifest;
  if (id !== form.mod) return 'The ID in your JAR is ' + show(id) + ', but the form says ' + show(form.mod) + '.';
  if (version !== form.version) return 'The version in your JAR is ' + show(version) + ', but the form says ' + show(form.version) + '.';
  if (!form.java) return;
  if (type === 'standalone' ? form.games.join() !== 'own' : form.games.includes('own'))
    return type === 'standalone' ? 'Your JAR says type: standalone. Under Games, tick only “Its own standalone game”.'
      : 'Your JAR isn’t a standalone game. Under Games, tick the games it works with instead.';
  if (type !== 'standalone' && baseGame !== 'any' && form.games.join() !== baseGame)
    return 'Your JAR says baseGame: ' + (baseGame || '(nothing)').slice(0, 20) + '. Tick only that game. If the mod works with more than one, ' +
      'change it to baseGame: any, then build the JAR and zip the source again.';
  if (!source) return;
  if (!source.manifest) return 'We couldn’t find ' + sourcePath + ' in your source zip. Zip your project’s src folder.';
  const refused = source.names.filter(name => packed.test(name));
  if (refused.length) return 'Your source zip has built or packed files, which we can’t accept: ' +
    refused.slice(0, 3).map(name => name.slice(-80)).join(', ') + (refused.length > 3 ? ' and ' + (refused.length - 3) + ' more' : '') +
    '. Zip only your project’s src folder, then choose it again.';
  if (!source.names.some(name => name.endsWith('.java'))) return 'Your source zip has no .java files. Zip your project’s src folder.';
  const different = compared.filter(key => (jar.manifest![key] ?? '') !== (source.manifest![key] ?? ''));
  if (different.length) return 'Your JAR and source zip have different openggf-mod.yaml files. ' + different.map(key =>
    key + ' is ' + show(jar.manifest![key]) + ' in the JAR and ' + show(source.manifest![key]) + ' in the source').join('; ') +
    '. Build the JAR again from this source, then choose both files again.';
}
