import { describe, it, expect, vi, afterEach } from 'vitest';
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
  it('drops newer rolling multi-* server tags from live data', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ([
      { tag_name: 'multi-next-latest', name: 'Multiplayer master (next, rolling)', html_url: 'u', prerelease: true,
        published_at: '2026-12-01T00:00:00Z', assets: [{ name: 'openggf-racing-server.zip', browser_download_url: 's' }] },
      { tag_name: 'multi-dev-latest', name: 'Multiplayer master (develop, rolling)', html_url: 'u', prerelease: true,
        published_at: '2026-11-30T00:00:00Z', assets: [] },
      { tag_name: 'v0.7.20261105', name: 'v0.7.20261105', html_url: 'u', prerelease: false,
        published_at: '2026-11-06T00:00:00Z', assets: [] },
    ]) })));
    const r = await getReleaseData();
    expect(r.source).toBe('live');
    expect(r.releases.map((x) => x.tag)).toEqual(['v0.7.20261105']);
  });
  it('drops rolling multi-* server tags from the cache fallback', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 })));
    const r = await getReleaseData({ cache: [mk('multi-next-latest', true), mk('multi-dev-latest', true), mk('v0.7')] });
    expect(r.source).toBe('cache');
    expect(r.releases.map((x) => x.tag)).toEqual(['v0.7']);
  });
  it('treats a live list of only server tags as empty and uses the cache', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ([
      { tag_name: 'multi-dev-latest', name: 'm', html_url: 'u', prerelease: true, published_at: '2026-12-01T00:00:00Z', assets: [] },
    ]) })));
    const r = await getReleaseData({ cache: [mk('v0.7')] });
    expect(r.source).toBe('cache');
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
  it('skips rolling server tags and prefers the newest stable', () => {
    const list = [mk('multi-next-latest', true), mk('multi-dev-latest', true), mk('v0.8-rc1', true), mk('v0.7')];
    expect(selectPlayerRelease(list)?.tag).toBe('v0.7');
    expect(selectHeroVersion(list)).toEqual({ label: 'v0.7', isPre: false });
  });
  it('falls back to the newest player prerelease, never a server tag', () => {
    expect(selectPlayerRelease([mk('multi-dev-latest', true), mk('v0.8-rc1', true)])?.tag).toBe('v0.8-rc1');
    expect(selectPlayerRelease([mk('multi-dev-latest', true)])).toBeUndefined();
  });
});
