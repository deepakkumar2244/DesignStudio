import { createId, type Layer, type LayerBase } from "./project";

type Box = Pick<LayerBase, "x" | "y" | "width" | "height" | "rotation">;

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

function rotate(x: number, y: number, deg: number): { x: number; y: number } {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Centre of a layer box in page coordinates. */
export function layerCenter(box: Box): { x: number; y: number } {
  const half = rotate(box.width / 2, box.height / 2, box.rotation);
  return { x: box.x + half.x, y: box.y + half.y };
}

/** New x/y/rotation so the layer turns around its centre (what users expect from a rotation field). */
export function rotateAroundCenter<T extends Box>(box: T, rotation: number): T {
  const center = layerCenter(box);
  const half = rotate(box.width / 2, box.height / 2, rotation);
  return { ...box, rotation, x: round3(center.x - half.x), y: round3(center.y - half.y) };
}

/** Axis-aligned bounds of a (possibly rotated) layer box. */
export function layerBounds(box: Box): Bounds {
  const corners = [
    { x: 0, y: 0 },
    { x: box.width, y: 0 },
    { x: 0, y: box.height },
    { x: box.width, y: box.height },
  ].map((p) => {
    const r = rotate(p.x, p.y, box.rotation);
    return { x: box.x + r.x, y: box.y + r.y };
  });
  return {
    left: Math.min(...corners.map((c) => c.x)),
    top: Math.min(...corners.map((c) => c.y)),
    right: Math.max(...corners.map((c) => c.x)),
    bottom: Math.max(...corners.map((c) => c.y)),
  };
}

export function unionBounds(bounds: readonly Bounds[]): Bounds | null {
  if (bounds.length === 0) return null;
  return {
    left: Math.min(...bounds.map((b) => b.left)),
    top: Math.min(...bounds.map((b) => b.top)),
    right: Math.max(...bounds.map((b) => b.right)),
    bottom: Math.max(...bounds.map((b) => b.bottom)),
  };
}

/** Moves a layer (and, for groups, all its children, which use page coordinates). */
export function translateLayer<T extends Layer>(layer: T, dx: number, dy: number): T {
  if (dx === 0 && dy === 0) return layer;
  const moved = { ...layer, x: round3(layer.x + dx), y: round3(layer.y + dy) };
  if (moved.type === "group") {
    return { ...moved, props: { children: moved.props.children.map((c) => translateLayer(c, dx, dy)) } } as T;
  }
  return moved;
}

/** Deep copy with fresh ids (children too), optionally offset. */
export function cloneLayer<T extends Layer>(layer: T, dx = 0, dy = 0): T {
  const copy = { ...translateLayer(layer, dx, dy), id: createId() };
  if (copy.type === "group") {
    return { ...copy, props: { children: copy.props.children.map((c) => cloneLayer(c)) } } as T;
  }
  return copy;
}
