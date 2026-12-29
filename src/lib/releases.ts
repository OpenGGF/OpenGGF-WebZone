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

/** Multiplayer racing-server builds (rolling `multi-*` tags) are not game releases. */
export const isGameRelease = (r: Release) => !/^multi-/i.test(r.tag);

export async function getReleaseData(
  opts: { token?: string; cache?: Release[] } = {},
): Promise<{ releases: Release[]; source: 'live' | 'cache' | 'none' }> {
  try {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    // GitHub lets this answer be cached for a minute, and a build often starts seconds after a file is added.
    const res = await fetch(`${API}&fresh=${Date.now()}`, { headers });
    if (!res.ok) throw new Error(`GitHub API ${res.status}`);
    const data = await res.json();
    const releases = Array.isArray(data) ? data.map(normalize).filter(isGameRelease) : [];
    if (releases.length) return { releases, source: 'live' };
    throw new Error('empty');
  } catch {
    const cache = (opts.cache || []).filter(isGameRelease);
    if (cache.length) return { releases: cache, source: 'cache' };
    return { releases: [], source: 'none' };
  }
}

/** A file a desktop player can run. Source archives, checksums and APKs don't count. */
const DESKTOP = /^OpenGGF-(windows\.zip|macos\.zip|linux\.tar\.gz|universal\.jar)$/i;
const playable = (r: Release) => r.assets.some((a) => DESKTOP.test(a.name));

/** The release the site presents and offers for download: the newest stable one that desktop
    players can actually download, so an Android-only or source-only release never takes over. */
export const selectRelease = (releases: Release[]): Release | undefined =>
  releases.find((r) => !r.prerelease && playable(r)) ?? releases.find((r) => !r.prerelease)
  ?? releases.find(playable) ?? releases[0];

export function selectHeroVersion(
  releases: Release[], fallback?: string,
): { label: string; isPre: boolean } | null {
  const release = selectRelease(releases);
  if (release) return { label: release.prerelease ? `${release.tag} (pre)` : release.tag, isPre: release.prerelease };
  if (fallback) return { label: fallback, isPre: false };
  return null;
}

/** First version that plays Sonic CD. Nothing about it is built into the site before then. */
export const SONIC_CD_SINCE = 0.8;

/** Whether a version label is at least `since`, by number: 0.10 is newer than 0.8. */
export function hasReached(label: string | undefined, since: number): boolean {
  const rank = (v: string) => {
    const m = v.match(/(\d+)\.(\d+)/);
    return m ? Number(m[1]) * 1000 + Number(m[2]) : 0;
  };
  return rank(label ?? '') >= rank(since.toFixed(1));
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
