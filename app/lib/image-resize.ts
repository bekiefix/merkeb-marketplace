// Runs in the BROWSER: shrinks a photo before upload to save mobile data.
// Produces WebP (or JPEG on browsers that can't make WebP).

export type ResizedImage = { blob: Blob; width: number; height: number };

export const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024; // phones can take big photos

export async function resizeImage(file: File, maxSide: number, quality = 0.82): Promise<ResizedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`“${file.name}” can't be read. Please use a JPG, PNG or WebP photo.`);
  }

  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Your browser can't process photos.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const toBlob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  let blob = await toBlob("image/webp");
  if (!blob || blob.type !== "image/webp") blob = await toBlob("image/jpeg");
  if (!blob) throw new Error(`“${file.name}” couldn't be converted.`);

  return { blob, width, height };
}
