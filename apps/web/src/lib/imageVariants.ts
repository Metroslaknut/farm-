/**
 * Shrink a photo in the browser before upload (no server-side image library): one copy per width, WebP where the
 * browser can encode it, JPEG otherwise (Safari before 17 returns PNG for `image/webp`). Never upscales.
 */
export const PRODUCT_PHOTO_WIDTHS = { large: 800, small: 400 } as const;
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

export async function resizeImage(file: Blob, maxWidth: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxWidth / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const webp = await encode(canvas, 'image/webp', 0.82);
    if (webp && webp.type === 'image/webp') return webp;
    const jpeg = await encode(canvas, 'image/jpeg', 0.85);
    if (!jpeg) throw new Error('The photo could not be converted');
    return jpeg;
  } finally {
    bitmap.close();
  }
}

/** The two copies a product photo is uploaded as: 800 px for the product page, 400 px for cards. */
export async function productPhotoVariants(file: Blob): Promise<{ large: Blob; small: Blob }> {
  const large = await resizeImage(file, PRODUCT_PHOTO_WIDTHS.large);
  const small = await resizeImage(file, PRODUCT_PHOTO_WIDTHS.small);
  return { large, small };
}
