// Post art lives in public/ at up to 1920x1080 PNG, so cards link a small WebP that
// src/pages/thumbs/ makes at build time.
const LOCAL = /^\/news-assets\/(.+)\.(?:png|jpe?g|webp)$/i;

/** Card-sized version of a public news image; anything else is returned as it is. */
export const thumbFor = (src: string) => src.replace(LOCAL, '/thumbs/$1.webp');
export const isThumbable = (src: unknown): src is string => typeof src === 'string' && LOCAL.test(src);
export const thumbParam = (src: string) => src.replace(LOCAL, '$1');
