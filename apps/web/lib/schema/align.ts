/** Align and distribute, as pure functions over layers. */
import { layerBounds, translateLayer, unionBounds, type Bounds } from "./geometry";
import type { Layer } from "./project";

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";

/**
 * Aligns layers to each other (2+ layers) or to `page` (one layer).
 * Locked layers stay where they are but still count as the reference.
 */
export function alignLayers(layers: readonly Layer[], mode: AlignMode, page: { width: number; height: number }): Layer[] {
  const target: Bounds | null =
    layers.length === 1 ? { left: 0, top: 0, right: page.width, bottom: page.height } : unionBounds(layers.map(layerBounds));
  if (!target) return [...layers];

  return layers.map((layer) => {
    if (layer.locked) return layer;
    const b = layerBounds(layer);
    let dx = 0;
    let dy = 0;
    switch (mode) {
      case "left":
        dx = target.left - b.left;
        break;
      case "center":
        dx = (target.left + target.right) / 2 - (b.left + b.right) / 2;
        break;
      case "right":
        dx = target.right - b.right;
        break;
      case "top":
        dy = target.top - b.top;
        break;
      case "middle":
        dy = (target.top + target.bottom) / 2 - (b.top + b.bottom) / 2;
        break;
      case "bottom":
        dy = target.bottom - b.bottom;
        break;
    }
    return translateLayer(layer, dx, dy);
  });
}

/** Equal gaps between 3+ layers, keeping the first and last in place. Returns layers in input order. */
export function distributeLayers(layers: readonly Layer[], axis: DistributeAxis): Layer[] {
  if (layers.length < 3) return [...layers];
  const horizontal = axis === "horizontal";
  const items = layers.map((layer, index) => ({ layer, index, b: layerBounds(layer) }));
  const start = (b: Bounds) => (horizontal ? b.left : b.top);
  const size = (b: Bounds) => (horizontal ? b.right - b.left : b.bottom - b.top);
  items.sort((a, z) => start(a.b) + size(a.b) / 2 - (start(z.b) + size(z.b) / 2));

  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) return [...layers];
  const span = start(last.b) + size(last.b) - start(first.b);
  const total = items.reduce((sum, i) => sum + size(i.b), 0);
  const gap = (span - total) / (items.length - 1);

  const result = [...layers];
  let cursor = start(first.b);
  for (const item of items) {
    const delta = item.layer.locked ? 0 : cursor - start(item.b);
    result[item.index] = horizontal ? translateLayer(item.layer, delta, 0) : translateLayer(item.layer, 0, delta);
    cursor += size(item.b) + gap;
  }
  return result;
}
