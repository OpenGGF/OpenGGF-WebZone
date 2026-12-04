export interface Release {
  tag: string; name: string; url: string; prerelease: boolean;
  publishedAt: string; body: string; assets: { name: string; url: string }[];
}
const API = 'https://api.github.com/repos/OpenGGF/OpenGGF/releases?per_page=20';

function normalize(raw: any): Release {
  return {
    tag: raw.tag_name, name: raw.name || raw.tag_name, url: raw.html_url,
    prerelease: !!raw.prerelease, publishedAt: raw.published_at, body: raw.body || '',
    assets: (raw.assets || []).map((a: any) => ({ name: a.name, url: a.browser_download_url })),
  };
}

/**
 * Rolling multiplayer racing-server builds (`multi-*` tags such as `multi-dev-latest`)
 * are published on the same GitHub repo but are not player downloads.
 */
export const isPlayerRelease = (r: Release) => !/^multi-/i.test(r.tag);

export async function getReleaseData(
  opts: { token?: string; cache?: Release[] } = {},
): Promise<{ releases: Release[]; source: 'live' | 'cache' | 'none' }> {
  try {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(API, { headers });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const data = await res.json();
    const releases = Array.isArray(data) ? data.map(normalize).filter(isPlayerRelease) : [];
    if (releases.length) return { releases, source: 'live' };
    throw new Error('empty');
  } catch {
    const cache = (opts.cache ?? []).filter(isPlayerRelease);
    if (cache.length) return { releases: cache, source: 'cache' };
    return { releases: [], source: 'none' };
  }
}

/** The release players should get: the newest stable one, else the newest prerelease. */
export function selectPlayerRelease(releases: Release[]): Release | undefined {
  const player = releases.filter(isPlayerRelease);
  return player.find((r) => !r.prerelease) ?? player[0];
}

export function selectHeroVersion(
  releases: Release[], fallback?: string,
): { label: string; isPre: boolean } | null {
  const r = selectPlayerRelease(releases);
  if (r) return r.prerelease ? { label: `${r.tag} (pre)`, isPre: true } : { label: r.tag, isPre: false };
  if (fallback) return { label: fallback, isPre: false };
  return null;
}

/**
 * Pruned version for the title-card "ACT/VER" slot: drop a leading `v` and keep only
 * major.minor (everything past the first decimal is removed). Returns null when the
 * label can't be parsed (so the VER label + number are simply hidden).
 *   "v0.5.20260502 (prerelease)" -> "0.5"   ·   "v1.2" -> "1.2"   ·   "nightly" -> null
 */
export function shortVersion(version: { label: string } | null | undefined): string | null {
  if (!version?.label) return null;
  const m = version.label.replace(/^v/i, '').match(/^(\d+\.\d+)/);
  return m ? m[1] : null;
}
