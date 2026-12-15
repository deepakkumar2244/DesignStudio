/**
 * Non-destructive crop for image layers. The crop rectangle is stored in the original
 * image's pixel space; the original asset is never touched.
 */
import type { ImageLayer, Rect } from "./project";

const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function fullCrop(layer: ImageLayer): Rect {
  return { x: 0, y: 0, width: layer.props.naturalWidth, height: layer.props.naturalHeight };
}

/** Keeps a crop inside the image and at least `min` pixels in size. */
export function clampCrop(crop: Rect, naturalWidth: number, naturalHeight: number, min = 1): Rect {
  const width = Math.min(Math.max(crop.width, min), naturalWidth);
  const height = Math.min(Math.max(crop.height, min), naturalHeight);
  const x = Math.min(Math.max(crop.x, 0), naturalWidth - width);
  const y = Math.min(Math.max(crop.y, 0), naturalHeight - height);
  return { x: round3(x), y: round3(y), width: round3(width), height: round3(height) };
}

/** Largest crop with `aspect` (width / height) centred on `crop`, inside the image. */
export function fitAspect(crop: Rect, aspect: number, naturalWidth: number, naturalHeight: number): Rect {
  const cx = crop.x + crop.width / 2;
  const cy = crop.y + crop.height / 2;
  let width = crop.width;
  let height = width / aspect;
  if (height > crop.height) {
    height = crop.height;
    width = height * aspect;
  }
  return clampCrop({ x: cx - width / 2, y: cy - height / 2, width, height }, naturalWidth, naturalHeight);
}

export type CropHandle = "move" | "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

/**
 * New crop after dragging `handle` by (dx, dy) original pixels, starting from `start`.
 * With an `aspect` (width / height) the shape is kept.
 */
export function dragCrop(
  start: Rect,
  handle: CropHandle,
  dx: number,
  dy: number,
  aspect: number | null,
  naturalWidth: number,
  naturalHeight: number,
): Rect {
  if (handle === "move") {
    return clampCrop({ ...start, x: start.x + dx, y: start.y + dy }, naturalWidth, naturalHeight);
  }
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  if (handle.includes("w")) left = Math.min(left + dx, right - 1);
  if (handle.includes("e")) right = Math.max(right + dx, left + 1);
  if (handle.includes("n")) top = Math.min(top + dy, bottom - 1);
  if (handle.includes("s")) bottom = Math.max(bottom + dy, top + 1);
  left = Math.max(0, left);
  top = Math.max(0, top);
  right = Math.min(naturalWidth, right);
  bottom = Math.min(naturalHeight, bottom);

  if (aspect) {
    let width = right - left;
    let height = bottom - top;
    if (handle === "n" || handle === "s") width = height * aspect;
    else height = width / aspect;
    // Keep the fixed edge in place and stay inside the image.
    const maxW = handle.includes("w") ? right : naturalWidth - left;
    const maxH = handle.includes("n") ? bottom : naturalHeight - top;
    const fit = Math.min(1, maxW / width, maxH / height);
    width *= fit;
    height *= fit;
    if (handle.includes("w")) left = right - width;
    else right = left + width;
    if (handle.includes("n")) top = bottom - height;
    else bottom = top + height;
  }
  return clampCrop({ x: left, y: top, width: right - left, height: bottom - top }, naturalWidth, naturalHeight);
}

/**
 * Applies a crop (null = no crop) while keeping the visible pixels where they are on the page:
 * the display scale stays the same and the layer box moves/resizes to the new crop.
 * Works with flips and rotation.
 */
export function cropImageLayer(layer: ImageLayer, crop: Rect | null): ImageLayer {
  const { naturalWidth, naturalHeight, flipX, flipY } = layer.props;
  const prev = layer.props.crop ?? fullCrop(layer);
  const next = crop ? clampCrop(crop, naturalWidth, naturalHeight) : fullCrop(layer);
  const sx = layer.width / prev.width;
  const sy = layer.height / prev.height;

  // Offset of the new top-left from the old one, in unrotated display pixels.
  const ox = (flipX ? prev.x + prev.width - (next.x + next.width) : next.x - prev.x) * sx;
  const oy = (flipY ? prev.y + prev.height - (next.y + next.height) : next.y - prev.y) * sy;
  const rad = (layer.rotation * Math.PI) / 180;
  const dx = ox * Math.cos(rad) - oy * Math.sin(rad);
  const dy = ox * Math.sin(rad) + oy * Math.cos(rad);

  const isFull = next.x === 0 && next.y === 0 && next.width === naturalWidth && next.height === naturalHeight;
  return {
    ...layer,
    x: round3(layer.x + dx),
    y: round3(layer.y + dy),
    width: round3(next.width * sx),
    height: round3(next.height * sy),
    props: { ...layer.props, crop: isFull ? null : next },
  };
}
