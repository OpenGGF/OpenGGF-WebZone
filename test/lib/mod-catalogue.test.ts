import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { catalogueRoot, getPreview, filterPacks, loadGallery } from '../../src/lib/mod-catalogue';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pin = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const root = catalogueRoot('https://example.invalid/mods');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAJ/lDosGgAAAABJRU5ErkJggg==', 'base64');
const shot = { width: 1, height: 1, sha256: createHash('sha256').update(png).digest('hex'), size: png.length };
const pack = { id: 'theme', name: 'Seaside', version: '1.0.0', baseGame: 's2', kind: 'MUSIC', engineApiRange: '*',
  authors: ['Composer'], description: 'A tune', sha256: 'a'.repeat(64), size: 20 };
const listing = { id: 'theme', added: '2026-12-05', notes: 'New percussion', licence: 'CC0',
  featured: true, screenshots: [shot] };
const index = { formatVersion: 2, revision: 4, expires: '2099-01-01T00:00:00Z', releases: [pack],
  listings: [listing], revokedSha256: ['b'.repeat(64)] };

function storage() {
  const items = new Map<string, string>();
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => {
    items.set(key, value);
  } };
}
function serve(value: unknown, corrupt = false) {
  const bytes = Buffer.from(JSON.stringify(value));
  const signature = sign(null, bytes, privateKey);
  if (corrupt) signature[1] ^= 1;
  const mock = vi.fn(async (url: URL) => {
    if (url.pathname === '/mods/catalogue.sig') return new Response(signature);
    if (url.pathname === '/mods/catalogue.json') return new Response(bytes);
    if (url.pathname === '/mods/previews/' + shot.sha256 + '.png') return new Response(png);
    throw new Error('Unexpected URL');
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => vi.unstubAllGlobals());

describe('signed catalogue consumer', () => {
  it('authenticates before listing and reads previews only on demand', async () => {
    const mock = serve(index);
    const { gallery, offline } = await loadGallery(root, pin, storage());
    expect(offline).toBe(false);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(gallery.packs[0].authors).toEqual(['Composer']);
    expect((await getPreview(root, gallery.packs[0].screenshots[0])).size).toBe(png.length);
    expect(mock).toHaveBeenCalledTimes(3);
    await expect(getPreview(root, { ...shot, width: 300 })).rejects.toThrow();
    await expect(getPreview(root, { ...shot, size: shot.size - 1 })).rejects.toThrow();
    await expect(getPreview(root, { ...shot, sha256: '../attack' })).rejects.toThrow();
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it('allows a second tab to finish the same first visit and honours a newer withdrawal', async () => {
    const state = storage();
    serve(index);
    const tabs = await Promise.all([loadGallery(root, pin, state), loadGallery(root, pin, state)]);
    expect(tabs.map(tab => tab.offline)).toEqual([false, false]);

    const withdrawn = { ...index, revision: 5, releases: [], listings: [],
      revokedSha256: [...index.revokedSha256, pack.sha256] };
    const other = storage();
    serve(withdrawn);
    await loadGallery(root, pin, other);
    serve(index);
    let first = true;
    const raced = {
      getItem(key: string) {
        const from = first ? state : other;
        first = false;
        return from.getItem(key);
      },
      setItem: vi.fn(),
    };
    const result = await loadGallery(root, pin, raced);
    expect(result.gallery.revision).toBe(5);
    expect(result.gallery.packs).toEqual([]);
    expect(raced.setItem).not.toHaveBeenCalled();
  });

  it('keeps the last verified copy across offline, replay, mutation and revocation loss', async () => {
    const state = storage();
    serve(index);
    await loadGallery(root, pin, state);
    for (const response of [{ ...index, revision: 2 }, { ...index, expires: '2100-01-01T00:00:00Z' },
      { ...index, revision: 5, revokedSha256: [] }]) {
      serve(response);
      const result = await loadGallery(root, pin, state);
      expect(result.offline).toBe(true);
      expect(result.gallery.revision).toBe(4);
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Offline')));
    expect((await loadGallery(root, pin, state)).offline).toBe(true);
  });

  it('rejects an untrusted host, modified signature, expired or ill-formed signed metadata', async () => {
    for (const url of ['http://example.org/', 'file:///bad', 'https://name:pw@example.org'])
      expect(() => catalogueRoot(url)).toThrow();
    serve(index, true);
    await expect(loadGallery(root, pin, storage())).rejects.toThrow();
    for (const response of [{ ...index, expires: '2001-01-01T00:00:00Z' }, { ...index, revokedSha256: [pack.sha256] },
      { ...index, listings: [] }, { ...index, releases: [{ ...pack, url: 'https://example.org/' }] },
      { ...index, releases: [{ ...pack, size: 33554433 }] },
      { ...index, listings: [{ ...listing, screenshots: [shot, shot] }] },
      { ...index, releases: [{ ...pack, kind: 'CODE' }] },
      { ...index, releases: [{ ...pack, description: 'x'.repeat(2 * 1024 * 1024) }] }]) {
      serve(response);
      await expect(loadGallery(root, pin, storage())).rejects.toThrow();
    }
  });

  it('combines the search and filters and sorts without mutating editorial order', async () => {
    serve(index);
    const [theme] = (await loadGallery(root, pin, storage())).gallery.packs;
    const recent = { ...theme, name: 'City', kind: 'RESKIN' as const, featured: false, added: '2026-12-10' };
    const filters = { game: '', kind: '', search: '', order: 'featured' as const };
    const packs = [recent, theme];
    expect(filterPacks(packs, filters)).toEqual([theme, recent]);
    expect(filterPacks(packs, { ...filters, order: 'recent' })).toEqual([recent, theme]);
    expect(filterPacks(packs, { ...filters, game: 's2', kind: 'MUSIC', search: 'COMPOSER' })).toEqual([theme]);
    expect(filterPacks(packs, { ...filters, game: 's3k' })).toEqual([]);
    expect(packs[0]).toBe(recent);
  });
});
