/**
 * Outlines for shape kinds that are not simple primitives (line, arrow, star),
 * in the layer's own box coordinates (0,0)–(w,h). Engine-independent.
 */
import type { ShapeKind } from "@/lib/schema/project";

export type PathShapeKind = Extract<ShapeKind, "line" | "arrow" | "star">;

export interface Polyline {
  points: { x: number; y: number }[];
  closed: boolean;
}

export function isPathShape(kind: ShapeKind): kind is PathShapeKind {
  return kind === "line" || kind === "arrow" || kind === "star";
}

/** Line and arrow are drawn with a stroke only. */
export function isStrokeOnlyShape(kind: ShapeKind): boolean {
  return kind === "line" || kind === "arrow";
}

export function starPoints(w: number, h: number, points = 5, innerRatio = 0.5): { x: number; y: number }[] {
  const cx = w / 2;
  const cy = h / 2;
  const result: { x: number; y: number }[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 1 : innerRatio;
    const angle = -Math.PI / 2 + (i * Math.PI) / points;
    result.push({ x: cx + Math.cos(angle) * r * (w / 2), y: cy + Math.sin(angle) * r * (h / 2) });
  }
  return result;
}

export function shapeOutline(kind: PathShapeKind, width: number, height: number): Polyline[] {
  const w = Math.max(width, 0);
  const h = Math.max(height, 0);
  const mid = h / 2;
  switch (kind) {
    case "line":
      return [{ points: [{ x: 0, y: mid }, { x: w, y: mid }], closed: false }];
    case "arrow": {
      const head = Math.min(h / 2, w / 3);
      return [
        { points: [{ x: 0, y: mid }, { x: w, y: mid }], closed: false },
        { points: [{ x: w - head, y: 0 }, { x: w, y: mid }, { x: w - head, y: h }], closed: false },
      ];
    }
    case "star":
      return [{ points: starPoints(w, h), closed: true }];
  }
}

const n = (v: number) => Math.round(v * 1000) / 1000;

/** SVG path data for an outline, shifted by (dx, dy). */
export function outlineToPathData(outline: readonly Polyline[], dx = 0, dy = 0): string {
  return outline
    .map(({ points, closed }) => {
      const [first, ...rest] = points;
      if (!first) return "";
      const body = [`M ${n(first.x + dx)} ${n(first.y + dy)}`, ...rest.map((p) => `L ${n(p.x + dx)} ${n(p.y + dy)}`)];
      if (closed) body.push("Z");
      return body.join(" ");
    })
    .filter(Boolean)
    .join(" ");
}
