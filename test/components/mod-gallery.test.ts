import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ModGallery from '../../src/components/ModGallery.astro';

describe('mod gallery', () => {
  it('has a useful offline page without a host or public key', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(ModGallery);
    expect(html).toContain('Creator handbook');
    expect(html).toContain('isn’t connected');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Submit a pack for review');
  });
  it('includes the complete search, install and review paths when configured', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(ModGallery, {
      props: { url: 'https://example.invalid/', pin: 'test', submissions: 'https://review.invalid/' },
    });
    for (const text of ['role="search"', 'Featured first', 'Recently added', 'Sonic CD', 'Campaigns',
      'Release details', 'Mods → Discover → Online mods', 'href="https://review.invalid/"', 'aria-live="polite"'])
      expect(html).toContain(text);
  });
});
