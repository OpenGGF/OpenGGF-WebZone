import { describe, it, expect } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import RandomTitleCard from '../../src/components/RandomTitleCard.astro';

describe('RandomTitleCard', () => {
  it('renders the three cartridge title-card variants (the before-paint selector lives in BaseLayout)', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(RandomTitleCard, { props: { version: { label: 'v0.5', isPre: false } } });
    // all three variant wrappers present
    expect(html).toContain('data-variant="s1"');
    expect(html).toContain('data-variant="s2"');
    expect(html).toContain('data-variant="s3k"');
    // each variant's hero
    expect(html).toContain('data-hero="s1"');
    expect(html).toContain('data-hero="s2"');
    expect(html).toContain('data-hero="s3k"');
    expect(html).not.toContain('data-hero="scd"');
  });
  it('adds the Sonic CD card when the release has it, with the version on the gear and no autoplay', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(RandomTitleCard, { props: {
      version: { label: 'v0.8.20261225', isPre: false }, cards: ['s1', 's2', 'scd', 's3k'] } });
    expect(html).toContain('data-variant="scd"');
    expect(html).toMatch(/promo-scd[^"]*\.mp4/);
    expect(html).toMatch(/<b[^>]*>0\.8<\/b>/);
    expect(html).not.toContain('autoplay');
  });
});
