import type { Release } from './releases';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import yaml from 'js-yaml';

export interface Platform {
  id: string; label: string; icon: string; match: string;
  /** Used when the release has no native asset for this platform (e.g. the universal JAR). */
  fallback?: string; fallbackNote?: string;
}
export interface AssetMatch { platform: Platform; assetUrl: string | null; note?: string; }

export function loadPlatforms(): Platform[] {
  // Use process.cwd() (project root) so this works both in source and in Astro's
  // SSG build output (where import.meta.url resolves to dist/, not src/).
  const p = join(process.cwd(), 'src', 'data', 'download-platforms.yaml');
  return yaml.load(readFileSync(p, 'utf8')) as Platform[];
}

export function matchAssets(
  release: Release | undefined, platforms: Platform[],
): AssetMatch[] {
  const find = (pattern: string) => {
    const re = new RegExp(pattern, 'i');
    return release?.assets.find((a) => re.test(a.name));
  };
  return platforms.map((platform) => {
    if (!release) return { platform, assetUrl: null };
    const hit = find(platform.match);
    if (hit) return { platform, assetUrl: hit.url };
    const alt = platform.fallback ? find(platform.fallback) : undefined;
    if (alt) return { platform, assetUrl: alt.url, note: platform.fallbackNote ?? alt.name };
    return { platform, assetUrl: null };
  });
}
