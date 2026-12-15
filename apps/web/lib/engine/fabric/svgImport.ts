/**
 * SVG import: parses an SVG with Fabric's loadSVGFromString and converts every shape
 * into a `vector-path` layer with its transform baked into the path data.
 * Several shapes become one group layer. Text and embedded images are skipped.
 * Only geometry and colours are read; nothing from the file is executed or rendered as HTML.
 */
import {
  Circle,
  Color,
  Ellipse,
  FabricImage,
  FabricText,
  Gradient,
  Line,
  Path,
  Point,
  Polygon,
  Polyline,
  Rect,
  loadSVGFromString,
  util,
  type FabricObject,
  type TMat2D,
  type TSimplePathData,
} from "fabric";
import type { Size, SvgImportResult } from "@/lib/engine/CanvasEngine";
import { createLayerBase } from "@/lib/schema/factories";
import { layerSchema, type Color as ColorValue, type Layer, type Stroke, type VectorPathLayer } from "@/lib/schema/project";
import { createObject, readLayer, round } from "./layerObjects";

/** Imported artwork is scaled to this fraction of the page's shorter side. */
const FIT_FRACTION = 0.5;
/** Bezier constant for drawing an ellipse with four cubic curves. */
const KAPPA = 0.5522847498;
const ORIGIN = new Point(0, 0);

interface LocalPath {
  path: TSimplePathData;
  offset: Point;
}

interface ImportedShape {
  path: TSimplePathData;
  fill: ColorValue;
  stroke: Stroke | null;
  opacity: number;
}

function ellipsePath(rx: number, ry: number): TSimplePathData {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    ["M", rx, 0],
    ["C", rx, ky, kx, ry, 0, ry],
    ["C", -kx, ry, -rx, ky, -rx, 0],
    ["C", -rx, -ky, -kx, -ry, 0, -ry],
    ["C", kx, -ry, rx, -ky, rx, 0],
    ["Z"],
  ];
}

/** Rectangle centred on the origin, with optional rounded corners (cubic approximation). */
function rectPath(width: number, height: number, rxIn: number, ryIn: number): TSimplePathData {
  const x = -width / 2;
  const y = -height / 2;
  const rx = Math.min(Math.max(rxIn, 0), width / 2);
  const ry = Math.min(Math.max(ryIn, 0), height / 2);
  if (rx === 0 || ry === 0) {
    return [["M", x, y], ["L", x + width, y], ["L", x + width, y + height], ["L", x, y + height], ["Z"]];
  }
  const kx = rx * (1 - KAPPA);
  const ky = ry * (1 - KAPPA);
  const r = x + width;
  const b = y + height;
  return [
    ["M", x + rx, y],
    ["L", r - rx, y],
    ["C", r - kx, y, r, y + ky, r, y + ry],
    ["L", r, b - ry],
    ["C", r, b - ky, r - kx, b, r - rx, b],
    ["L", x + rx, b],
    ["C", x + kx, b, x, b - ky, x, b - ry],
    ["L", x, y + ry],
    ["C", x, y + ky, x + kx, y, x + rx, y],
    ["Z"],
  ];
}

/** The object's outline in its own (centred) coordinate space. */
function toLocalPath(obj: FabricObject): LocalPath | null {
  if (obj instanceof Path) return { path: obj.path, offset: obj.pathOffset };
  if (obj instanceof Rect) {
    // SVG: a missing rx/ry takes the other's value.
    const rx = obj.rx || obj.ry;
    const ry = obj.ry || obj.rx;
    return { path: rectPath(obj.width, obj.height, rx, ry), offset: ORIGIN };
  }
  if (obj instanceof Circle) return { path: ellipsePath(obj.radius, obj.radius), offset: ORIGIN };
  if (obj instanceof Ellipse) return { path: ellipsePath(obj.rx, obj.ry), offset: ORIGIN };
  if (obj instanceof Polyline) {
    const path: TSimplePathData = obj.points.map((p, i) => (i === 0 ? ["M", p.x, p.y] : ["L", p.x, p.y]));
    if (obj instanceof Polygon) path.push(["Z"]);
    return { path, offset: obj.pathOffset };
  }
  if (obj instanceof Line) {
    const p = obj.calcLinePoints();
    return { path: [["M", p.x1, p.y1], ["L", p.x2, p.y2]], offset: ORIGIN };
  }
  return null;
}

function toHexColor(value: string): ColorValue | null {
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "" || trimmed === "none") return null;
  if (trimmed === "transparent") return "transparent";
  const color = new Color(trimmed);
  return color.getAlpha() >= 1 ? `#${color.toHex().toLowerCase()}` : `#${color.toHexa().toLowerCase()}`;
}

function paintToColor(paint: unknown): ColorValue | null {
  if (typeof paint === "string") return toHexColor(paint);
  if (paint instanceof Gradient) {
    const first = paint.colorStops[0];
    return first ? toHexColor(first.color) : null;
  }
  return null;
}

function matrixScale(m: TMat2D): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

function bounds(path: TSimplePathData): { left: number; top: number; width: number; height: number } {
  const measured = new Path(path, { strokeWidth: 0 });
  return { left: measured.left, top: measured.top, width: measured.width, height: measured.height };
}

export async function svgToLayer(svg: string, target: Size): Promise<SvgImportResult> {
  const { objects } = await loadSVGFromString(svg);

  const shapes: ImportedShape[] = [];
  let skipped = 0;
  for (const obj of objects) {
    if (!obj || obj instanceof FabricText || obj instanceof FabricImage) {
      skipped += 1;
      continue;
    }
    const local = toLocalPath(obj);
    if (!local) {
      skipped += 1;
      continue;
    }
    const matrix = obj.calcTransformMatrix();
    const strokeColor = obj.strokeWidth > 0 ? paintToColor(obj.stroke) : null;
    shapes.push({
      path: util.transformPath(local.path, matrix, local.offset),
      fill: paintToColor(obj.fill) ?? "transparent",
      stroke: strokeColor ? { color: strokeColor, width: obj.strokeWidth * matrixScale(matrix) } : null,
      opacity: obj.opacity,
    });
  }
  if (shapes.length === 0) throw new Error("The SVG has no shapes that can be imported");

  // Fit the artwork into the page and centre it.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const b = bounds(shape.path);
    // Strokes scale with the artwork, so include them to fit the visible size exactly.
    const half = (shape.stroke?.width ?? 0) / 2;
    minX = Math.min(minX, b.left - half);
    minY = Math.min(minY, b.top - half);
    maxX = Math.max(maxX, b.left + b.width + half);
    maxY = Math.max(maxY, b.top + b.height + half);
  }
  const artW = maxX - minX;
  const artH = maxY - minY;
  const box = Math.min(target.width, target.height) * FIT_FRACTION;
  const scale = Math.min(artW > 0 ? box / artW : Infinity, artH > 0 ? box / artH : Infinity, Number.MAX_VALUE);
  const safeScale = Number.isFinite(scale) ? scale : 1;
  const fit: TMat2D = [
    safeScale,
    0,
    0,
    safeScale,
    target.width / 2 - (minX + artW / 2) * safeScale,
    target.height / 2 - (minY + artH / 2) * safeScale,
  ];

  const children: VectorPathLayer[] = shapes.map((shape, i) => {
    const d = util.joinPath(util.transformPath(shape.path, fit, ORIGIN), 3);
    const stroke = shape.stroke ? { color: shape.stroke.color, width: round(shape.stroke.width * safeScale) } : null;
    // Measure exactly like the engine will draw it, so positions round-trip.
    const measured = new Path(d, { strokeWidth: stroke?.width ?? 0, strokeUniform: true });
    return {
      ...createLayerBase({
        name: `Path ${i + 1}`,
        x: round(measured.left),
        y: round(measured.top),
        width: round(measured.width),
        height: round(measured.height),
        opacity: shape.opacity,
      }),
      type: "vector-path",
      props: { d, fill: shape.fill, stroke },
    };
  });

  let layer: Layer;
  const [only] = children;
  if (children.length === 1 && only) {
    layer = { ...only, name: "SVG" };
  } else {
    // Let Fabric compute the group box, then read it back so the group round-trips exactly.
    const draft: Layer = { ...createLayerBase({ name: "SVG", width: 0, height: 0 }), type: "group", props: { children } };
    layer = readLayer(createObject(draft));
  }
  return { layer: layerSchema.parse(layer), skipped };
}
