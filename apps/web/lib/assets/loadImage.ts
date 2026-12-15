const cache = new Map<string, Promise<HTMLImageElement>>();

/** Loads (and caches) an image element for `src`. Failed loads are not cached. */
export function loadImage(src: string): Promise<HTMLImageElement> {
  let promise = cache.get(src);
  if (!promise) {
    promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous"; // keeps canvases exportable for CORS-enabled URLs
      img.onload = () => resolve(img);
      img.onerror = () => {
        cache.delete(src);
        reject(new Error(`Could not load image ${src}`));
      };
      img.src = src;
    });
    cache.set(src, promise);
  }
  return promise;
}
