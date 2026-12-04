import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { matchAssets, loadPlatforms, type Platform } from '../../src/lib/platforms';
import type { Release } from '../../src/lib/releases';

const platforms: Platform[] = [
  { id: 'win', label: 'Windows', icon: '🪟', match: 'windows|win|\\.exe' },
  { id: 'mac', label: 'macOS', icon: '🍎', match: 'mac|darwin|\\.dmg' },
];
const release: Release = {
  tag: 'v0.5', name: 'v0.5', url: 'u', prerelease: false, publishedAt: '', body: '',
  assets: [{ name: 'OpenGGF-windows.exe', url: 'win-url' }],
};

describe('matchAssets', () => {
  it('matches an asset to its platform by regex', () => {
    const r = matchAssets(release, platforms);
    expect(r.find((x) => x.platform.id === 'win')?.assetUrl).toBe('win-url');
  });
  it('returns null assetUrl for platforms with no match', () => {
    const r = matchAssets(release, platforms);
    expect(r.find((x) => x.platform.id === 'mac')?.assetUrl).toBeNull();
  });
  it('returns all-null when release is undefined', () => {
    const r = matchAssets(undefined, platforms);
    expect(r.every((x) => x.assetUrl === null)).toBe(true);
  });
});

describe('matchAssets with the real platform table', () => {
  const cache = JSON.parse(readFileSync('src/data/releases.cache.json', 'utf8')) as Release[];
  const v07 = cache.find((r) => r.tag === 'v0.7.20261105')!;
  const v06 = cache.find((r) => r.tag === 'v0.6.20260917')!;
  const byId = (r: Release) => Object.fromEntries(matchAssets(r, loadPlatforms()).map((m) => [m.platform.id, m]));

  it('links Windows/Linux to assets published on the release', () => {
    const m = byId(v07);
    expect(m.win.assetUrl).toBe(v07.assets.find((a) => a.name === 'OpenGGF-windows.zip')!.url);
    expect(m.linux.assetUrl).toBe(v07.assets.find((a) => a.name === 'OpenGGF-linux.tar.gz')!.url);
    expect(m.win.note).toBeUndefined();
  });
  it('gives macOS the same-release universal JAR when there is no native package', () => {
    const m = byId(v07);
    expect(m.mac.assetUrl).toBe(v07.assets.find((a) => a.name === 'OpenGGF-universal.jar')!.url);
    expect(m.mac.note).toMatch(/universal JAR/);
  });
  it('prefers the native macOS package when the release has one', () => {
    const m = byId(v06);
    expect(m.mac.assetUrl).toBe(v06.assets.find((a) => a.name === 'OpenGGF-macos.zip')!.url);
    expect(m.mac.note).toBeUndefined();
  });
  it('matches nothing on a rolling server release', () => {
    const server: Release = { ...release, tag: 'multi-dev-latest', assets: [{ name: 'openggf-racing-server.zip', url: 's' }] };
    expect(matchAssets(server, loadPlatforms()).every((m) => m.assetUrl === null)).toBe(true);
  });
});
