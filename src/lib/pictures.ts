// Turns whatever picture a creator has into the small PNG the gallery takes.
// Drawing it again also drops anything hidden in the file, such as a location.
import { maxShot } from './mod-submission';

export async function smallPng(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file);
  let scale = Math.min(1, 640 / image.width, 480 / image.height);
  try {
    for (;; scale *= 0.85) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'));
      if (!png) throw new Error('No picture');
      if (png.size <= maxShot || canvas.width < 32) return png;
    }
  } finally {
    image.close();
  }
}
