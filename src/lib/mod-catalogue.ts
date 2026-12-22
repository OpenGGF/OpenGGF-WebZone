// The website only reads the signed index and previews. Discover owns package downloads.
export const games = { s1: 'Sonic 1', s2: 'Sonic 2', s3k: 'Sonic 3 & Knuckles', scd: 'Sonic CD' };
export const kinds = { MUSIC: 'Music', RESKIN: 'Reskins', CAMPAIGN: 'Campaigns' };
export interface Screenshot { sha256: string; size: number; width: number; height: number }
export interface Pack {
  id: string; name: string; authors: string[]; description: string; version: string;
  baseGame: keyof typeof games; kind: keyof typeof kinds; engineApiRange: string;
  size: number; sha256: string;
  added: string; featured: boolean; notes: string; licence: string; screenshots: Screenshot[];
}
export interface Gallery {
  revision: number; expires: number; revoked: Set<string>; packs: Pack[];
}
export interface Filters {
  search: string; game: string; kind: string; order: 'featured' | 'recent' | 'name';
}

const maxIndex = 2 * 1024 * 1024;
const maxPreview = 512 * 1024;
const hash = /^[0-9a-f]{64}$/;
const version = /^(0|[1-9]\d{0,9})(\.(0|[1-9]\d{0,9})){2}$/;
const utf8 = new TextEncoder();

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid mod catalogue');
}
function fields(value: unknown, names: string): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  const keys = names.split(' ');
  check(Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)));
}
function label(value: unknown, limit: number): asserts value is string {
  check(typeof value === 'string' && value.trim() && value.length <= limit &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(value));
}
function positive(value: unknown, max: number): asserts value is number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max);
}
function preview(value: unknown): Screenshot {
  fields(value, 'sha256 size width height');
  const { sha256, size, width, height } = value;
  check(typeof sha256 === 'string' && hash.test(sha256));
  positive(size, maxPreview);
  positive(width, 640);
  positive(height, 480);
  return { sha256, size, width, height };
}

function parse(value: unknown): Gallery {
  fields(value, 'formatVersion revision expires releases revokedSha256 listings');
  const { formatVersion, revision, expires, releases, listings, revokedSha256 } = value;
  check(formatVersion === 2);
  positive(revision, Number.MAX_SAFE_INTEGER);
  check(typeof expires === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3,9})?Z$/.test(expires)
    && Number.isFinite(Date.parse(expires)));
  check(Array.isArray(releases) && releases.length <= 512 &&
    Array.isArray(listings) && listings.length === releases.length);
  check(Array.isArray(revokedSha256) && revokedSha256.length <= 4096 &&
    revokedSha256.every(v => typeof v === 'string' && hash.test(v)));
  const revoked = new Set<string>(revokedSha256);
  check(revoked.size === revokedSha256.length);
  const used = new Set(revoked);
  const editorial = new Map<string, Pick<Pack, 'featured' | 'added' | 'notes' | 'licence' | 'screenshots'>>();
  for (const item of listings) {
    fields(item, 'id added featured notes licence screenshots');
    const { id, added, featured, notes, licence, screenshots } = item;
    check(typeof id === 'string' && !editorial.has(id) && typeof featured === 'boolean');
    check(typeof added === 'string' && /^\d{4}-\d\d-\d\d$/.test(added) &&
      new Date(added).toISOString().startsWith(added));
    label(notes, 1024);
    label(licence, 128);
    check(Array.isArray(screenshots) && screenshots.length <= 3);
    const shots = screenshots.map(preview);
    check(new Set(shots.map(s => s.sha256)).size === shots.length);
    editorial.set(id, { added, featured, notes, licence, screenshots: shots });
  }
  let bytes = 0;
  const packs = releases.map((item: unknown): Pack => {
    fields(item, 'id name authors description version baseGame engineApiRange kind size sha256');
    const { id, name, authors, description, version: v, baseGame, engineApiRange, kind, size, sha256 } = item;
    check(typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id) && id !== 'openggf');
    const details = editorial.get(id);
    check(details && editorial.delete(id));
    label(name, 192);
    label(description, 4096);
    label(engineApiRange, 139);
    check(Array.isArray(authors) && authors.length >= 1 && authors.length <= 32);
    authors.forEach(a => label(a, 192));
    check(typeof v === 'string' && version.test(v) && v.split('.').every(n => Number(n) <= 2147483647));
    check(typeof baseGame === 'string' && Object.hasOwn(games, baseGame));
    check(typeof kind === 'string' && Object.hasOwn(kinds, kind));
    positive(size, 32 * 1024 * 1024);
    bytes += size;
    check(bytes <= 8 * 1024 ** 3);
    check(typeof sha256 === 'string' && hash.test(sha256) && !used.has(sha256));
    used.add(sha256);
    return { id, name, authors, description, version: v, size, sha256, engineApiRange,
      baseGame: baseGame as keyof typeof games, kind: kind as keyof typeof kinds, ...details };
  });
  return { revision, expires: Date.parse(expires), packs, revoked };
}

export function filterPacks(packs: Pack[], filters: Filters): Pack[] {
  const term = filters.search.trim().toLowerCase();
  return packs.filter(p => (!filters.game || p.baseGame === filters.game) && (!filters.kind || p.kind === filters.kind)
    && [p.name, p.id, ...p.authors, p.description, p.notes].some(v => v.toLowerCase().includes(term)))
    .sort((a, b) => (filters.order === 'featured' && Number(b.featured) - Number(a.featured)) ||
      (filters.order !== 'name' && b.added.localeCompare(a.added)) || a.name.localeCompare(b.name));
}

export function catalogueRoot(url: string): URL {
  const root = new URL(url);
  check(root.protocol === 'https:' && !root.username && !root.password && !root.search && !root.hash);
  if (!root.pathname.endsWith('/')) root.pathname += '/';
  return root;
}

async function get(url: URL, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, {
    redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(12000),
  });
  check(response.status === 200 && response.body);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      check(size + value.length <= limit);
      bytes.set(value, size);
      size += value.length;
    }
    return bytes.subarray(0, size);
  } finally {
    await reader.cancel();
  }
}

function decode(value: string) {
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

// Never accept a key, a URL or a package plan from the feed. Recheck saved bytes
// with the pinned key even after expiry so an old response cannot reset the floor.
export async function loadGallery(root: URL, spki: string, storage: Pick<Storage, 'getItem' | 'setItem'>) {
  const pin = await crypto.subtle.importKey('spki', decode(spki), 'Ed25519', false, ['verify']);
  async function verify(bytes: Uint8Array<ArrayBuffer>, sig: Uint8Array<ArrayBuffer>) {
    check(bytes.length <= maxIndex && sig.length === 64);
    check(await crypto.subtle.verify('Ed25519', pin, sig, bytes));
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { gallery: parse(JSON.parse(text)), text };
  }
  async function receipt(value: string | null) {
    if (value === null) return null;
    const old = JSON.parse(value);
    return verify(utf8.encode(old.text), decode(old.signature));
  }
  async function download() {
    const [bytes, signature] = await Promise.all([
      get(new URL('catalogue.json', root), maxIndex), get(new URL('catalogue.sig', root), 64),
    ]);
    return { ...await verify(bytes, signature), signature };
  }

  // Keep network waits outside the lock. Even a failed request can use a
  // withdrawal that another tab accepted while we were fetching.
  const next = await download().catch(() => null);
  const slot = 'openggf-mods:' + spki;
  return navigator.locks.request(slot, async () => {
    const previous = await receipt(storage.getItem(slot));
    function saved() {
      check(previous && previous.gallery.expires > Date.now());
      return { gallery: previous.gallery, offline: true };
    }
    if (!next || next.gallery.expires <= Date.now()) return saved();
    if (next.text === previous?.text) return { gallery: next.gallery, offline: false };
    if (previous && (next.gallery.revision <= previous.gallery.revision ||
        [...previous.gallery.revoked].some(digest => !next.gallery.revoked.has(digest)))) return saved();

    const signature = btoa(String.fromCharCode(...next.signature));
    try {
      storage.setItem(slot, JSON.stringify({ text: next.text, signature }));
    } catch (error) {
      // Earlier withdrawals are a subset, so equal sizes mean none were added.
      if (error instanceof DOMException && error.name === 'QuotaExceededError' &&
          previous?.gallery.revoked.size === next.gallery.revoked.size) return saved();
      throw error;
    }
    return { gallery: next.gallery, offline: false };
  });
}

export async function getPreview(root: URL, shot: Screenshot): Promise<Blob> {
  preview(shot);
  const bytes = await get(new URL('previews/' + shot.sha256 + '.png', root), shot.size);
  check(bytes.length === shot.size);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  check(Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') === shot.sha256);
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  check(header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(8) === 13 && header.getUint32(12) === 0x49484452 &&
    header.getUint32(16) === shot.width && header.getUint32(20) === shot.height);
  return new Blob([bytes], { type: 'image/png' });
}
