/**
 * Bridges image layers and AI jobs: reads a layer's ORIGINAL pixels (never the filtered preview),
 * encodes masks, and adds an AI result as a NEW layer above the source (one undo step).
 * The original asset is never modified.
 */
import { readImageFile } from "@/lib/assets/imageUpload";
import { loadImage } from "@/lib/assets/loadImage";
import { createId, type ImageLayer } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { maskToGrayRGBA, type MaskBuffer } from "./mask";

function canvasToBlob(canvas: HTMLCanvasElement, type = "image/png"): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the image"))), type);
  });
}

/** Original image of the layer at its natural size, as a PNG blob. */
export async function layerOriginalBlob(layer: ImageLayer): Promise<Blob> {
  const img = await loadImage(layer.props.src);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas");
  ctx.drawImage(img, 0, 0);
  return canvasToBlob(canvas);
}

/** Grayscale PNG of the mask (white = selected), the format the AI service expects. */
export async function maskToPngBlob(mask: MaskBuffer): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = mask.width;
  canvas.height = mask.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas");
  ctx.putImageData(new ImageData(maskToGrayRGBA(mask), mask.width, mask.height), 0, 0);
  return canvasToBlob(canvas);
}

/**
 * Where the source image's pixel (0, 0) lands in a result of a different size, and at which scale
 * (from the AI job's meta: Expand adds borders, Product Photo scales and centres the product).
 */
export interface ResultPlacement {
  offset: readonly [number, number];
  scale: number;
}

/** Reads `offset` and `scale` from job meta, if the job reported them. */
export function placementFromMeta(meta: Record<string, unknown> | null | undefined): ResultPlacement | undefined {
  const offset = meta?.offset;
  const scale = meta?.scale;
  if (!Array.isArray(offset) || offset.length !== 2 || typeof scale !== "number" || !(scale > 0)) return undefined;
  const [x, y] = offset;
  if (typeof x !== "number" || typeof y !== "number") return undefined;
  return { offset: [x, y], scale };
}

/**
 * Box of a result layer so that it lines up with `source` on the page: the result's pixels that came
 * from the source sit exactly over the source's pixels (rotation and crop taken into account).
 */
export function placeResult(source: ImageLayer, outWidth: number, outHeight: number, placement: ResultPlacement): { x: number; y: number; width: number; height: number } {
  const crop = source.props.crop ?? { x: 0, y: 0, width: source.props.naturalWidth, height: source.props.naturalHeight };
  const sx = source.width / crop.width;
  const sy = source.height / crop.height;
  const k = placement.scale;
  const dx = (-placement.offset[0] / k - crop.x) * sx;
  const dy = (-placement.offset[1] / k - crop.y) * sy;
  const rad = (source.rotation * Math.PI) / 180;
  return {
    x: source.x + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: source.y + dx * Math.sin(rad) + dy * Math.cos(rad),
    width: (outWidth / k) * sx,
    height: (outHeight / k) * sy,
  };
}

/**
 * Adds `result` as a new image layer right above `source`, with the same position, size, rotation,
 * crop and flips, so it lines up exactly. With `placement` (results of another size) the box is
 * computed so the shared pixels line up. Returns the new layer id.
 */
export async function addResultLayer(source: ImageLayer, result: Blob, label: string, placement?: ResultPlacement): Promise<string> {
  const file = new File([result], `${source.name}-${label}.png`, { type: "image/png" });
  const asset = await readImageFile(file);
  const state = useEditorStore.getState();
  const page = selectActivePage(state);
  if (!page) throw new Error("No page is open");
  const index = page.layers.findIndex((l) => l.id === source.id);
  const sameSize = asset.naturalWidth === source.props.naturalWidth && asset.naturalHeight === source.props.naturalHeight;
  const box = placement ? placeResult(source, asset.naturalWidth, asset.naturalHeight, placement) : null;
  const layer: ImageLayer = {
    ...source,
    ...(box ?? {}),
    id: createId(),
    name: `${source.name} (${label})`,
    locked: false,
    props: {
      ...source.props,
      assetId: asset.assetId,
      src: asset.src,
      naturalWidth: asset.naturalWidth,
      naturalHeight: asset.naturalHeight,
      // A crop in the original's pixel space only applies when the result has the same size.
      crop: sameSize && !placement ? source.props.crop : null,
    },
  };
  state.addLayer(layer, index >= 0 ? index + 1 : undefined);
  return layer.id;
}
