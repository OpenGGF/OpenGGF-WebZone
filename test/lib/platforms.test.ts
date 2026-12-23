import { describe, it, expect } from 'vitest';
import { loadPlatforms, matchAssets, type Platform } from '../../src/lib/platforms';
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
  it('leaves an onlyWithAsset platform out until its file is in the release', () => {
    const android = loadPlatforms().find((x) => x.id === 'android')!;
    const withApk = { ...release, assets: [...release.assets, { name: 'OpenGGF-android-beta.apk', url: 'apk-url' }] };
    expect(matchAssets(release, [android])).toEqual([]);
    expect(matchAssets(undefined, [android])).toEqual([]);
    expect(matchAssets(withApk, [android])[0].assetUrl).toBe('apk-url');
  });
  it('gives every 0.8 file to the right platform', () => {
    const names = ['OpenGGF-android-beta.apk', 'OpenGGF-creator-kit.zip', 'OpenGGF-linux.tar.gz', 'OpenGGF-macos.zip',
      'OpenGGF-universal-all-mods.jar', 'OpenGGF-universal.jar', 'OpenGGF-windows.zip'];
    const v08 = { ...release, assets: names.map((name) => ({ name, url: name })) };
    expect(Object.fromEntries(matchAssets(v08, loadPlatforms()).map((m) => [m.platform.id, m.assetUrl]))).toEqual({
      win: 'OpenGGF-windows.zip', mac: 'OpenGGF-macos.zip', linux: 'OpenGGF-linux.tar.gz', android: 'OpenGGF-android-beta.apk',
    });
  });
  it('returns all-null when release is undefined', () => {
    const r = matchAssets(undefined, platforms);
    expect(r.every((x) => x.assetUrl === null)).toBe(true);
  });
});
