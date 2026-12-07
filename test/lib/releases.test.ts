import { describe, it, expect, vi, afterEach } from 'vitest';
import { matchAssets, loadPlatforms } from '../../src/lib/platforms';
import { readFileSync } from 'node:fs';
import { selectHeroVersion, selectPlayerRelease, getReleaseData, type Release } from '../../src/lib/releases';

const mk = (tag: string, pre = false): Release => ({
  tag, name: tag, url: `https://github.com/OpenGGF/OpenGGF/releases/tag/${tag}`,
  prerelease: pre, publishedAt: '2026-06-01T00:00:00Z', body: '', assets: [],
});

afterEach(() => vi.unstubAllGlobals());

describe('selectHeroVersion', () => {
  it('prefers the latest non-prerelease', () => {
    expect(selectHeroVersion([mk('v0.6', true), mk('v0.5')])).toEqual({ label: 'v0.5', isPre: false });
  });
  it('falls back to prerelease marked (pre) when no stable exists', () => {
    expect(selectHeroVersion([mk('v0.6', true)])).toEqual({ label: 'v0.6 (pre)', isPre: true });
  });
  it('uses SITE_FALLBACK_VERSION string when no releases', () => {
    expect(selectHeroVersion([], 'v0.0')).toEqual({ label: 'v0.0', isPre: false });
  });
  it('returns null (hide plate) when nothing at all', () => {
    expect(selectHeroVersion([])).toBeNull();
  });
});

describe('getReleaseData', () => {
  it('uses live data on success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ([{
      tag_name: 'v0.5', name: 'v0.5', html_url: 'u', prerelease: false,
      published_at: '2026-04-11T00:00:00Z', body: 'notes', assets: [{ name: 'a.jar', browser_download_url: 'd' }],
    }]) })));
    const r = await getReleaseData();
    expect(r.source).toBe('live');
    expect(r.releases[0].tag).toBe('v0.5');
    expect(r.releases[0].assets[0].url).toBe('d');
  });
  it('falls back to committed cache when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const cache = [mk('v0.5')];
    const r = await getReleaseData({ cache });
    expect(r.source).toBe('cache');
    expect(r.releases[0].tag).toBe('v0.5');
  });
  it('drops multiplayer server releases from live data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ([
      { tag_name: 'multi-dev-latest', name: 'Multiplayer', html_url: 'u', prerelease: true, published_at: '2026-11-10T00:00:00Z', assets: [] },
      { tag_name: 'v0.7', name: 'v0.7', html_url: 'u', prerelease: false, published_at: '2026-11-05T00:00:00Z', assets: [] },
    ]) })));
    const r = await getReleaseData();
    expect(r.releases.map((x) => x.tag)).toEqual(['v0.7']);
  });
  it('drops multiplayer server releases from the cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const r = await getReleaseData({ cache: [mk('multi-next-latest', true), mk('v0.7')] });
    expect(r.releases.map((x) => x.tag)).toEqual(['v0.7']);
  });
  it('reports none when fetch fails and no cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network'); }));
    const r = await getReleaseData({ cache: [] });
    expect(r.source).toBe('none');
    expect(r.releases).toEqual([]);
  });
});

describe('selectPlayerRelease', () => {
  it('prefers the newest stable over a newer player prerelease and skips server tags', () => {
    const list = [mk('multi-next-latest', true), mk('v0.8-rc1', true), mk('v0.7')];
    expect(selectPlayerRelease(list)?.tag).toBe('v0.7');
  });
  it('falls back to the newest player prerelease, never a server tag', () => {
    expect(selectPlayerRelease([mk('multi-dev-latest', true), mk('v0.8-rc1', true)])?.tag).toBe('v0.8-rc1');
    expect(selectPlayerRelease([mk('multi-dev-latest', true)])).toBeUndefined();
  });
});

// The homepage derives the hero label and the download buttons from the same list;
// they must name the same release whichever data source won.
describe('hero and download buttons agree', () => {
  const asset = (tag: string, name: string) =>
    ({ name, url: `https://github.com/OpenGGF/OpenGGF/releases/download/${tag}/${name}` });
  const rel = (tag: string, pre: boolean, names: string[]): Release =>
    ({ ...mk(tag, pre), assets: names.map((n) => asset(tag, n)) });
  const tagsIn = (releases: Release[]) => {
    const r = selectPlayerRelease(releases);
    const urls = matchAssets(r, loadPlatforms()).map((m) => m.assetUrl);
    return { hero: selectHeroVersion(releases)?.label, urls };
  };

  it('a newer player prerelease with a native Mac build does not leak into the buttons', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ([
      { tag_name: 'v0.8-rc1', name: 'v0.8-rc1', html_url: 'u', prerelease: true, published_at: '2026-12-02T00:00:00Z',
        assets: [asset('v0.8-rc1', 'OpenGGF-macos.zip')].map((a) => ({ name: a.name, browser_download_url: a.url })) },
      { tag_name: 'v0.7', name: 'v0.7', html_url: 'u', prerelease: false, published_at: '2026-11-06T00:00:00Z',
        assets: ['OpenGGF-windows.zip', 'OpenGGF-universal.jar', 'OpenGGF-linux.tar.gz'].map((n) => asset('v0.7', n))
          .map((a) => ({ name: a.name, browser_download_url: a.url })) },
    ]) })));
    const { releases, source } = await getReleaseData();
    expect(source).toBe('live');
    const { hero, urls } = tagsIn(releases);
    expect(hero).toBe('v0.7');
    expect(urls).toHaveLength(3);
    for (const u of urls) expect(u).toContain('/download/v0.7/');
    expect(urls[1]).toMatch(/OpenGGF-universal\.jar$/);
  });

  it('the committed cache fallback gives the same release to hero and all three buttons', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network'); }));
    const cache = JSON.parse(readFileSync('src/data/releases.cache.json', 'utf8')) as Release[];
    const { releases, source } = await getReleaseData({ cache: [rel('v0.8-rc1', true, ['OpenGGF-macos.zip']), ...cache] });
    expect(source).toBe('cache');
    const { hero, urls } = tagsIn(releases);
    const tag = selectPlayerRelease(releases)!.tag;
    expect(hero).toBe(tag);
    expect(urls.every((u) => u?.includes(`/download/${tag}/`))).toBe(true);
  });
});
