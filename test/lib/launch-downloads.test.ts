import { describe, it, expect } from 'vitest';
import { loadPlatforms, matchAssets } from '../../src/lib/platforms';
import { selectHeroVersion, selectRelease, type Release } from '../../src/lib/releases';

const DESKTOP = ['OpenGGF-windows.zip', 'OpenGGF-linux.tar.gz', 'OpenGGF-universal.jar'];
const APK = 'OpenGGF-android-beta.apk';
const rel = (tag: string, day: number, names: string[], prerelease = false): Release => ({
  tag, name: tag, url: tag, prerelease, body: '', publishedAt: `2026-12-${day}T12:00:00Z`,
  assets: names.map((name) => ({ name, url: `${tag}/${name}` })),
});
const old = rel('v0.7', 10, DESKTOP);
const tiles = (releases: Release[]) => ({
  hero: selectHeroVersion(releases)?.label,
  ...Object.fromEntries(matchAssets(selectRelease(releases), loadPlatforms()).map((m) => [m.platform.id, m.assetUrl])),
});
const desktop08 = { hero: 'v0.8', win: 'v0.8/OpenGGF-windows.zip', mac: null, linux: 'v0.8/OpenGGF-linux.tar.gz', android: null };

describe('launch downloads', () => {
  it.each([true, false])('an Android-only release (prerelease: %s) changes nothing on the site', (pre) => {
    const beta = rel('v0.9-android', 24, [APK], pre);
    expect(tiles([beta, old])).toEqual(tiles([old]));
    expect(tiles([beta, rel('v0.8', 25, DESKTOP), old])).toEqual(desktop08);
  });
  it('APK attached to 0.8, after its checksum', () => {
    expect(tiles([rel('v0.8', 25, [`${APK}.sha256`, APK, ...DESKTOP]), old])).toEqual({ ...desktop08, android: `v0.8/${APK}` });
  });
  it('no APK, or only its checksum: no Android link yet', () => {
    expect(tiles([rel('v0.8', 25, DESKTOP), old])).toEqual(desktop08);
    expect(tiles([rel('v0.8', 25, [`${APK}.sha256`, ...DESKTOP]), old])).toEqual(desktop08);
  });
  it('OpenAL source and checksums listed first never reach a tile', () => {
    const extra = ['OpenGGF-openal-soft-source.tar.gz', 'openal-soft-1.24.3.tar.gz', 'OpenGGF-linux.tar.gz.sha256', 'OpenGGF-windows.zip.sha256'];
    expect(tiles([rel('v0.8', 25, [...extra, ...DESKTOP]), old])).toEqual(desktop08);
  });
  it('a 0.8 with only source files leaves 0.7 on offer', () => {
    expect(tiles([rel('v0.8', 25, ['openal-soft-1.24.3.tar.gz']), old])).toEqual(
      { hero: 'v0.7', win: 'v0.7/OpenGGF-windows.zip', mac: null, linux: 'v0.7/OpenGGF-linux.tar.gz', android: null });
  });
});
