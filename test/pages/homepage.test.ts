import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { articleFilms, watch } from '../../src/lib/films';

const read = (path: string) => readFileSync('dist' + path + 'index.html', 'utf8');

describe('homepage and feature tour', () => {
  let home: string;
  let tour: string;
  beforeAll(() => {
    const result = spawnSync('npm', ['run', 'build:astro'], {
      encoding: 'utf8', env: { ...process.env, SITE_PREVIEW_VERSION: 'v0.8.20261231' },
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    home = read('/');
    tour = read('/features/');
  }, 120_000);

  it('puts the highlights after the games and keeps downloads, releases, news and FAQ in order', () => {
    expect(home).toContain('OpenGGF');
    let last = -1;
    for (const id of ['games', 'features', 'download', 'releases', 'news', 'faq']) {
      const i = home.indexOf(`id="${id}"`);
      expect(i, id).toBeGreaterThan(last);
      last = i;
    }
    expect(existsSync('dist/rss.xml')).toBe(true);
    expect(home.match(/href="\/features\/"[^>]*>See features/g)).toHaveLength(4);
  });

  it('distinguishes normal rewind support from the cartridge Boss Rush route', () => {
    for (const html of [home, tour]) {
      expect(html.toLowerCase()).toContain('all four games');
      expect(html).toContain('49 fights');
      expect(html).toContain('Sonic CD support is still to be confirmed');
      expect(html).toContain('split-screen Competition');
    }
    expect(home).toContain('href="/features/#rewind"');
    expect(home).toContain('href="/features/#boss-rush"');
    expect(tour).toContain('data-start="48"');
    expect(tour).toContain('data-start="4.5"');
    expect(tour.match(/name="picture-width"/g)).toHaveLength(4);
  });

  it('ships local, poster-first clips with native controls and valid media', () => {
    const players = tour.match(/<video\b[^>]+>/g) ?? [];
    expect(players).toHaveLength(11);
    expect(home.match(/<div [^>]*\bdata-clip\b/g)).toHaveLength(2);
    expect(tour).not.toContain('<iframe');
    for (const player of players) {
      expect(player).toContain('preload="none"');
      expect(player).toContain('controls');
      expect(player).toContain('playsinline');
      expect(player).toContain('aria-label="');
      expect(player).not.toContain('autoplay');
      expect(player).toMatch(/poster="\/_astro\/[^"]+\.webp"/);
      expect(player).toMatch(/src="\/_astro\/[^"]+\.mp4"/);
    }
    for (const [, url] of tour.matchAll(/<(?:video|img)\s[^>]*?\bsrc="([^"]+)"/g)) {
      const { size } = statSync('dist' + url);
      expect(size, url).toBeGreaterThan(0);
      expect(size, url).toBeLessThan(25 * 1024 * 1024);
    }
    for (const [, poster] of tour.matchAll(/\bposter="([^"]+)"/g)) expect(existsSync('dist' + poster), poster).toBe(true);
  });

  it('keeps jump links, guide sections and the published films reachable', () => {
    const anchors = [...tour.matchAll(/href="(\/[^"#]*)?#([^"]+)"/g)];
    for (const [, path = '/features/', id] of anchors) {
      expect(read(path).includes(`id="${id}"`), path + '#' + id).toBe(true);
    }
    for (const [, id] of home.matchAll(/href="\/features\/#([^"]+)"/g)) {
      expect(tour).toContain(`id="${id}"`);
    }
    const films = new Set([...tour.matchAll(/href="(https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11})"/g)].map(([, url]) => url));
    expect(films.size).toBe(25);
    for (const [slug, film] of Object.entries(articleFilms)) {
      const article = read('/news/' + slug + '/');
      expect(article).toContain(`href="${watch(film.video)}"`);
      expect(article).toContain(`href="/features/#${film.section}"`);
      expect(tour).toContain(`id="${film.section}"`);
      expect(films.has(watch(film.video))).toBe(true);
    }
  });
});
