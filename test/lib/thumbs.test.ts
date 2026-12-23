import { it, expect } from 'vitest';
import { isThumbable, thumbFor } from '../../src/lib/thumbs';

it('points public news pictures at their generated thumbnail and leaves the rest alone', () => {
  expect(thumbFor('/news-assets/a/hero.png')).toBe('/thumbs/a/hero.webp');
  expect(thumbFor('/news-assets/a/clip.gif')).toBe('/news-assets/a/clip.gif');
  expect(thumbFor('https://example.com/x.png')).toBe('https://example.com/x.png');
  expect(isThumbable(undefined)).toBe(false);
});
