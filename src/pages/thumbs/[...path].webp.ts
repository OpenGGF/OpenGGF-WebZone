import type { APIRoute } from 'astro';
import { join } from 'node:path';
import sharp from 'sharp';
import { getPublishedNews } from '../../lib/news';
import { FEATURE_ART } from '../../lib/features';
import { isThumbable, thumbParam } from '../../lib/thumbs';

export async function getStaticPaths() {
  const art = [...(await getPublishedNews()).map((p) => p.data.image), ...FEATURE_ART].filter(isThumbable);
  return [...new Set(art)].map((src) => ({ params: { path: thumbParam(src) }, props: { src } }));
}

export const GET: APIRoute = async ({ props }) => {
  const file = join(process.cwd(), 'public', props.src);
  const body = await sharp(file).resize({ width: 960, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  return new Response(new Uint8Array(body), { headers: { 'Content-Type': 'image/webp' } });
};
