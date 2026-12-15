import type { ImageLayerSource } from "@/lib/schema/factories";
import { createId } from "@/lib/schema/project";
import { objectUrlFor, putAsset } from "./assetStore";

export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp"];
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export class ImageUploadError extends Error {}

export function isSvgFile(file: File): boolean {
  return file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
}

function naturalSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new ImageUploadError("This image could not be read."));
    img.src = src;
  });
}

/** Stores the original file and returns what an image layer needs. The file itself is never changed. */
export async function readImageFile(file: File): Promise<ImageLayerSource> {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    throw new ImageUploadError(`${file.name}: use PNG, JPG, WebP, GIF, AVIF or BMP.`);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ImageUploadError(`${file.name} is larger than 25 MB.`);
  }
  const assetId = createId();
  await putAsset(assetId, file);
  const src = objectUrlFor(assetId, file);
  const { width, height } = await naturalSize(src);
  if (width === 0 || height === 0) throw new ImageUploadError(`${file.name} has no pixels.`);
  return { assetId, src, naturalWidth: width, naturalHeight: height, name: file.name.replace(/\.[^.]+$/, "") };
}
