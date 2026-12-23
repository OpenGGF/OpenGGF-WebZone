import { getImage } from 'astro:assets';
import { thumbFor } from './thumbs';

/** A post picture at card size, whether it is a public URL or an Astro-managed file. */
export const cardArt = async (image: string | ImageMetadata): Promise<string> =>
  typeof image === 'string' ? thumbFor(image)
    : (await getImage({ src: image, width: Math.min(960, image.width), format: 'webp' })).src;
