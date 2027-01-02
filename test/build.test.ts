import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

describe('astro build', () => {
  it('produces dist/index.html', () => {
    const result = spawnSync('npm', ['run', 'build:astro'], {
      stdio: 'inherit',
      shell: true,
    });
    expect(result.status).toBe(0);
    expect(existsSync('dist/index.html')).toBe(true);
  });
});

describe('Sonic CD', () => {
  // Everything a visitor could find: file names, page markup outside the articles, and styles.
  const traces = (version: string) => {
    const { status } = spawnSync('npm', ['run', 'build:astro'],
      { stdio: 'ignore', shell: true, env: { ...process.env, SITE_PREVIEW_VERSION: version } });
    expect(status).toBe(0);
    const files = readdirSync('dist', { recursive: true, encoding: 'utf8' });
    const pages = ['index', 'features/index', '404', 'mods/index', 'mods/submit/index', 'news/index', 'docs/index'].map((p) => `dist/${p}.html`).filter(existsSync);
    return {
      files: files.filter((f) => /scd/i.test(f)),
      pages: pages.filter((p) => /sonic[ -]?cd|scd/i.test(readFileSync(p, 'utf8'))),
      styles: files.filter((f) => f.endsWith('.css') && /scd|squada/i.test(readFileSync(`dist/${f}`, 'utf8'))),
      sheets: files.filter((f) => f.endsWith('.css')),
    };
  };
  it('is nowhere in the site before 0.8, and arrives with it under new stylesheet names', () => {
    const before = traces('v0.7.20261105');
    // Not `pages`: news published since 0.8 mentions Sonic CD whatever version is previewed.
    expect(before).toMatchObject({ files: [], styles: [] });
    expect(before.pages).not.toContain('dist/features/index.html');
    const after = traces('v0.8.20261225');
    expect(after.pages).toContain('dist/features/index.html');
    expect(after.files).toHaveLength(2);
    expect(after.pages.length).toBeGreaterThan(3);
    for (const sheet of after.styles) expect(before.sheets).not.toContain(sheet);
    expect(after.styles.length).toBeGreaterThan(0);
  });
});
