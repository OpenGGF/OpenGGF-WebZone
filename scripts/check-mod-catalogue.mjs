// Exercise WebZone's actual reader on an offline "ggfmod catalogue build" export.
// Inputs are a local distribution directory and an independently supplied SPKI key.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadGallery, getPreview } from '../src/lib/mod-catalogue.ts';

const [, , repository, key] = process.argv;
if (!repository || !key) throw new Error('Expected <repo> <public-key.der>');
const root = new URL('https://catalogue.invalid/');
globalThis.fetch = async url => {
  if (url.origin !== root.origin || !/^\/(catalogue\.(json|sig)|previews\/[a-f0-9]{64}\.png)$/.test(url.pathname))
    throw new Error('Unexpected catalogue request');
  return new Response(await readFile(join(repository, url.pathname)));
};
const cache = new Map();
const { gallery } = await loadGallery(root, (await readFile(key)).toString('base64'), {
  getItem: id => cache.get(id) ?? null,
  setItem: (id, value) => cache.set(id, value),
});
let previews = 0;
for (const pack of gallery.packs) {
  for (const shot of pack.screenshots) {
    await getPreview(root, shot);
    previews++;
  }
}
console.log('Verified revision %d. Packs %d. Screenshots %d.', gallery.revision, gallery.packs.length, previews);
