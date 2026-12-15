/**
 * Conversion between project layers and Fabric objects.
 *
 * - Every object created here remembers the layer it was built from (WeakMap), so
 *   properties the canvas cannot change (fill, path data…) round-trip untouched.
 * - Transforms are read back from Fabric in page coordinates, including objects
 *   that currently sit inside an ActiveSelection or a group.
 * - Objects use origin left/top, so `left/top` is the layer's (rotated) top-left corner,
 *   matching the schema convention. Fabric's box includes the stroke width.
 * - Text height is derived: the canvas measures it from the content, font and width.
 */
import {
  Ellipse,
  FabricImage,
  FabricObject,
  Group,
  Path,
  Point,
  Rect,
  Shadow,
  Textbox,
  Triangle,
  util,
  type TMat2D,
} from "fabric";
import {
  isPathShape,
  isStrokeOnlyShape,
  outlineToPathData,
  shapeOutline,
  type PathShapeKind,
  type Polyline,
} from "@/lib/engine/shapePaths";
import { loadImage } from "@/lib/assets/loadImage";
import { PREVIEW_MAX_SIZE, filterImage } from "@/lib/filters/client";
import { loadGoogleFont } from "@/lib/fonts/googleFonts";
import type {
  BlendMode,
  GroupLayer,
  ImageLayer,
  Layer,
  LayerBase,
  ShapeLayer,
  Stroke,
  TextLayer,
  VectorPathLayer,
} from "@/lib/schema/project";

export const ACCENT = "#8b5cf6";

// Selection handle style for every object, including Fabric-created ActiveSelections.
Object.assign(FabricObject.ownDefaults, {
  originX: "left",
  originY: "top",
  borderColor: ACCENT,
  borderScaleFactor: 1.5,
  cornerColor: "#ffffff",
  cornerStrokeColor: ACCENT,
  cornerStyle: "circle",
  cornerSize: 10,
  transparentCorners: false,
  padding: 0,
});

const layerData = new WeakMap<FabricObject, Layer>();

export function getLayerData(obj: FabricObject): Layer | undefined {
  return layerData.get(obj);
}

export function getLayerId(obj: FabricObject): string | undefined {
  return layerData.get(obj)?.id;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Rounds away float noise (and -0) so serialized JSON stays stable. */
export function round(value: number): number {
  const r = Math.round(value * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

export function normalizeAngle(angle: number): number {
  const r = round(((angle % 360) + 360) % 360);
  return r === 360 ? 0 : r;
}

function toComposite(mode: BlendMode): GlobalCompositeOperation {
  return mode === "normal" ? "source-over" : mode;
}

function strokeStyle(stroke: Stroke | null): { stroke: string | null; strokeWidth: number } {
  return stroke ? { stroke: stroke.color, strokeWidth: stroke.width } : { stroke: null, strokeWidth: 0 };
}

/** Rotation by `radians` around point `c`, as a Fabric matrix. */
function rotationAbout(radians: number, c: Point): TMat2D {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [cos, sin, -sin, cos, c.x - cos * c.x + sin * c.y, c.y - sin * c.x - cos * c.y];
}

function applyCommon(obj: FabricObject, layer: Layer, { position = true } = {}): void {
  obj.set({
    opacity: layer.opacity,
    visible: layer.visible,
    globalCompositeOperation: toComposite(layer.blendMode),
    lockMovementX: layer.locked,
    lockMovementY: layer.locked,
    lockRotation: layer.locked,
    lockScalingX: layer.locked,
    lockScalingY: layer.locked,
    hasControls: !layer.locked,
  });
  if (position) obj.set({ left: layer.x, top: layer.y, angle: layer.rotation });
  obj.setCoords();
}

function requestRender(obj: FabricObject): void {
  (obj.canvas ?? obj.group?.canvas)?.requestRenderAll();
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/**
 * Line, arrow and star: a Rect (so the box, stroke and controls behave exactly like a
 * rectangle) that draws its kind's outline instead of a rectangle.
 */
export class OutlineShape extends Rect {
  static override type = "DSOutlineShape";
  shapeKind: PathShapeKind = "star";

  private outline(): Polyline[] {
    return shapeOutline(this.shapeKind, this.width, this.height);
  }

  override _render(ctx: CanvasRenderingContext2D): void {
    const dx = -this.width / 2;
    const dy = -this.height / 2;
    ctx.beginPath();
    for (const { points, closed } of this.outline()) {
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x + dx, p.y + dy) : ctx.lineTo(p.x + dx, p.y + dy)));
      if (closed) ctx.closePath();
    }
    this._renderPaintInOrder(ctx);
  }

  override _toSVG(): string[] {
    const d = outlineToPathData(this.outline(), -this.width / 2, -this.height / 2);
    return ["<path ", "COMMON_PARTS", `d="${d}" />\n`];
  }
}

function shapeStyle(layer: ShapeLayer): { fill: string | null; stroke: string | null; strokeWidth: number } {
  const { kind, fill, stroke } = layer.props;
  if (isStrokeOnlyShape(kind)) {
    // Lines and arrows are pure strokes; fall back to the fill colour if no stroke is set.
    return { fill: null, stroke: stroke?.color ?? fill, strokeWidth: stroke?.width ?? Math.max(1, layer.height) };
  }
  return { fill, ...strokeStyle(stroke) };
}

function fitToBox(obj: FabricObject, layer: Layer): void {
  obj.set({
    scaleX: obj.width > 0 ? layer.width / obj.width : 1,
    scaleY: obj.height > 0 ? layer.height / obj.height : 1,
  });
}

function createShapeObject(layer: ShapeLayer): FabricObject {
  const { kind, radius } = layer.props;
  const style = { ...shapeStyle(layer), strokeUniform: true, strokeLineCap: "round" as const, strokeLineJoin: "round" as const };
  if (isPathShape(kind)) {
    const shape = new OutlineShape({ ...style, width: layer.width, height: layer.height });
    shape.shapeKind = kind;
    return shape;
  }
  switch (kind) {
    case "rect":
      return new Rect({ ...style, width: layer.width, height: layer.height, rx: radius, ry: radius });
    case "circle":
      return new Ellipse({ ...style, rx: layer.width / 2, ry: layer.height / 2 });
    case "triangle":
      return new Triangle({ ...style, width: layer.width, height: layer.height });
  }
}

function updateShapeObject(obj: FabricObject, prev: Layer, layer: ShapeLayer): boolean {
  if (prev.type !== "shape" || prev.props.kind !== layer.props.kind) return false;
  const { kind, radius } = layer.props;
  const style = shapeStyle(layer);
  if (isPathShape(kind) && obj instanceof OutlineShape) {
    obj.set({ ...style, width: layer.width, height: layer.height, scaleX: 1, scaleY: 1 });
  } else if (kind === "rect" && obj instanceof Rect && !(obj instanceof OutlineShape)) {
    obj.set({ ...style, width: layer.width, height: layer.height, scaleX: 1, scaleY: 1, rx: radius, ry: radius });
  } else if (kind === "circle" && obj instanceof Ellipse) {
    obj.set({ ...style, rx: layer.width / 2, ry: layer.height / 2, scaleX: 1, scaleY: 1 });
  } else if (kind === "triangle" && obj instanceof Triangle) {
    obj.set({ ...style, width: layer.width, height: layer.height, scaleX: 1, scaleY: 1 });
  } else {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

function textOptions(layer: TextLayer) {
  const p = layer.props;
  return {
    text: p.content,
    width: Math.max(1, layer.width),
    fontFamily: p.fontFamily,
    fontSize: p.fontSize,
    fontWeight: p.fontWeight,
    fontStyle: p.fontStyle,
    underline: p.underline,
    fill: p.fill,
    textAlign: p.textAlign,
    // Fabric's charSpacing is in 1/1000 em.
    charSpacing: p.fontSize > 0 ? (p.letterSpacing / p.fontSize) * 1000 : 0,
    lineHeight: p.lineHeight,
    ...strokeStyle(p.stroke),
    paintFirst: "stroke" as const,
    shadow: p.shadow
      ? new Shadow({ color: p.shadow.color, blur: p.shadow.blur, offsetX: p.shadow.offsetX, offsetY: p.shadow.offsetY })
      : null,
    editable: !layer.locked,
    scaleX: 1,
    scaleY: 1,
  };
}

function hideVerticalHandles(box: Textbox): void {
  // Height follows the text; top/bottom handles would only distort it.
  box.setControlsVisibility({ mt: false, mb: false });
}

function createTextObject(layer: TextLayer): Textbox {
  const box = new Textbox(layer.props.content, { ...textOptions(layer), splitByGrapheme: false });
  hideVerticalHandles(box);
  void loadGoogleFont(layer.props.fontFamily);
  return box;
}

function updateTextObject(obj: FabricObject, layer: TextLayer): boolean {
  if (!(obj instanceof Textbox)) return false;
  if (obj.fontFamily !== layer.props.fontFamily) void loadGoogleFont(layer.props.fontFamily);
  obj.set(textOptions(layer));
  obj.initDimensions();
  return true;
}

/** Re-measures text after web fonts finish loading. */
export function remeasureText(obj: FabricObject): boolean {
  if (obj instanceof Textbox) {
    obj.initDimensions();
    obj.dirty = true;
    obj.setCoords();
    return true;
  }
  if (obj instanceof Group) {
    let changed = false;
    for (const child of obj.getObjects()) changed = remeasureText(child) || changed;
    if (changed) obj.triggerLayout();
    return changed;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/** Shown until the image has loaded (or if it fails): a flat grey tile. */
function placeholderElement(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 2;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#cbd5e1";
    ctx.fillRect(0, 0, 2, 2);
  }
  return canvas;
}

/** Element pixels per original pixel (filtered previews may be smaller than the original). */
const elementScale = new WeakMap<FabricObject, number>();
/** Resolves when an image object shows its final (possibly filtered) pixels. */
const imageReady = new WeakMap<FabricObject, Promise<void>>();
const imageMaxSizes = new WeakMap<FabricObject, number>();
/** Give up waiting for a broken image after this long (the grey tile is kept). */
const IMAGE_READY_TIMEOUT_MS = 20_000;
/** Latest image request per object; older results are ignored. */
const imageTokens = new WeakMap<FabricObject, number>();
const refreshTimers = new WeakMap<FabricObject, ReturnType<typeof setTimeout>>();

function imageGeometry(layer: ImageLayer, k = 1) {
  const { crop, naturalWidth, naturalHeight, flipX, flipY } = layer.props;
  const width = (crop?.width ?? naturalWidth) * k;
  const height = (crop?.height ?? naturalHeight) * k;
  return {
    cropX: (crop?.x ?? 0) * k,
    cropY: (crop?.y ?? 0) * k,
    width,
    height,
    flipX,
    flipY,
    scaleX: width > 0 ? layer.width / width : 1,
    scaleY: height > 0 ? layer.height / height : 1,
  };
}

function elementWidth(el: HTMLImageElement | HTMLCanvasElement): number {
  return el instanceof HTMLImageElement ? el.naturalWidth : el.width;
}

/** Loads the original and, if the layer has adjustments, a filtered copy (in the filter worker). */
function refreshImageElement(image: FabricImage): Promise<void> {
  const token = (imageTokens.get(image) ?? 0) + 1;
  imageTokens.set(image, token);
  const layer = layerData.get(image);
  if (!layer || layer.type !== "image") return Promise.resolve();
  const { src } = layer.props;
  const maxSize = imageMaxSizes.get(image) ?? PREVIEW_MAX_SIZE;

  return loadImage(src)
    .then(async (img) => {
      const filtered = filterImage(src, img, layer.adjustments, maxSize);
      const element: HTMLImageElement | HTMLCanvasElement = filtered ? await filtered : img;
      const current = layerData.get(image);
      if (imageTokens.get(image) !== token || !current || current.type !== "image" || current.props.src !== src) return;
      const k = elementWidth(element) / current.props.naturalWidth || 1;
      elementScale.set(image, k);
      const g = imageGeometry(current, k);
      image.setElement(element, { width: g.width, height: g.height });
      image.set(g);
      image.setCoords();
      requestRender(image);
    })
    .catch(() => {
      // Keep what is shown (grey placeholder or the previous image); the original asset is intact.
    });
}

function createImageObject(layer: ImageLayer, maxSize: number): FabricImage {
  const geometry = imageGeometry(layer);
  const image = new FabricImage(placeholderElement(), geometry);
  image.set(geometry);
  imageMaxSizes.set(image, maxSize);
  // The layer data is attached by createObject right after this returns.
  const ready = new Promise<void>((resolve) => {
    queueMicrotask(() => void refreshImageElement(image).then(resolve));
    setTimeout(resolve, IMAGE_READY_TIMEOUT_MS);
  });
  imageReady.set(image, ready);
  return image;
}

/** Resolves when every image inside `obj` has loaded (or given up). */
export function whenObjectReady(obj: FabricObject): Promise<void> {
  if (obj instanceof Group) return Promise.all(obj.getObjects().map(whenObjectReady)).then(() => undefined);
  return imageReady.get(obj) ?? Promise.resolve();
}

function updateImageObject(obj: FabricObject, prev: Layer, layer: ImageLayer): boolean {
  if (!(obj instanceof FabricImage) || prev.type !== "image" || prev.props.src !== layer.props.src) return false;
  obj.set(imageGeometry(layer, elementScale.get(obj) ?? 1));
  if (JSON.stringify(prev.adjustments) !== JSON.stringify(layer.adjustments)) {
    // Slider drags produce many updates; only filter the latest one.
    clearTimeout(refreshTimers.get(obj));
    refreshTimers.set(
      obj,
      setTimeout(() => void refreshImageElement(obj), 16),
    );
  }
  return true;
}

// ---------------------------------------------------------------------------
// Vector paths and groups
// ---------------------------------------------------------------------------

function createVectorPath(layer: VectorPathLayer): Path {
  const path = new Path(layer.props.d, {
    fill: layer.props.fill,
    strokeUniform: true,
    ...strokeStyle(layer.props.stroke),
  });
  fitToBox(path, layer);
  return path;
}

/**
 * Children are stored in page coordinates. For a rotated group we un-rotate the children
 * around the group's centre, build an axis-aligned group, then rotate the group back.
 */
function createGroup(layer: GroupLayer, options: CreateOptions): Group {
  const children = layer.props.children.map((child) => createObject(child, options));
  const radians = util.degreesToRadians(layer.rotation);
  if (layer.rotation !== 0) {
    const center = new Point(layer.width / 2, layer.height / 2).rotate(radians).add(new Point(layer.x, layer.y));
    const unrotate = rotationAbout(-radians, center);
    for (const child of children) {
      util.applyTransformToObject(child, util.multiplyTransformMatrices(unrotate, child.calcTransformMatrix()));
    }
  }
  const group = new Group(children, { subTargetCheck: false, interactive: false });
  if (layer.rotation !== 0) group.rotate(layer.rotation);
  return group;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface CreateOptions {
  /** Largest side for filtered image pixels (preview vs export). */
  imageMaxSize?: number;
}

export function createObject(layer: Layer, options: CreateOptions = {}): FabricObject {
  let obj: FabricObject;
  switch (layer.type) {
    case "shape":
      obj = createShapeObject(layer);
      break;
    case "text":
      obj = createTextObject(layer);
      break;
    case "image":
      obj = createImageObject(layer, options.imageMaxSize ?? PREVIEW_MAX_SIZE);
      break;
    case "vector-path":
      obj = createVectorPath(layer);
      break;
    case "group":
      obj = createGroup(layer, options);
      break;
  }
  applyCommon(obj, layer, { position: layer.type !== "group" });
  layerData.set(obj, layer);
  return obj;
}

/**
 * Applies `layer` to an existing object (also bakes canvas scaling into the layer's size).
 * Returns false when the object must be re-created instead (type/kind/path/source changed, groups).
 */
export function updateObject(obj: FabricObject, layer: Layer): boolean {
  const prev = layerData.get(obj);
  if (!prev || prev.type !== layer.type) return false;

  let ok: boolean;
  switch (layer.type) {
    case "shape":
      ok = updateShapeObject(obj, prev, layer);
      break;
    case "text":
      ok = updateTextObject(obj, layer);
      break;
    case "image":
      ok = updateImageObject(obj, prev, layer);
      break;
    case "vector-path":
      ok = prev.type === "vector-path" && prev.props.d === layer.props.d && obj instanceof Path;
      if (ok) {
        obj.set({ fill: layer.props.fill, ...strokeStyle(layer.props.stroke) });
        fitToBox(obj, layer);
      }
      break;
    case "group":
      ok = false;
      break;
  }
  if (!ok) return false;

  applyCommon(obj, layer);
  layerData.set(obj, layer);
  return true;
}

/** Re-attaches layer data (recursively for groups) without touching the object. */
export function bindLayerData(obj: FabricObject, layer: Layer): void {
  layerData.set(obj, layer);
  if (layer.type === "group" && obj instanceof Group) {
    const objects = obj.getObjects();
    layer.props.children.forEach((child, i) => {
      const childObj = objects[i];
      if (childObj) bindLayerData(childObj, child);
    });
  }
}

type Transform = Pick<LayerBase, "x" | "y" | "width" | "height" | "rotation">;

function absoluteScale(obj: FabricObject): { x: number; y: number } {
  if (!obj.group) return { x: Math.abs(obj.scaleX), y: Math.abs(obj.scaleY) };
  const s = obj.getObjectScaling();
  return { x: s.x, y: s.y };
}

/** Transform of `obj` in page coordinates, even inside a group or ActiveSelection. */
export function readTransform(obj: FabricObject): Transform {
  const scale = absoluteScale(obj);
  const xy = obj.group ? obj.getXY() : new Point(obj.left, obj.top);
  return {
    x: round(xy.x),
    y: round(xy.y),
    width: round(obj.width * scale.x),
    height: round(obj.height * scale.y),
    rotation: normalizeAngle(obj.group ? obj.getTotalAngle() : obj.angle),
  };
}

export function readLayer(obj: FabricObject): Layer {
  const data = layerData.get(obj);
  if (!data) throw new Error("Fabric object is not linked to a layer");
  const transform = readTransform(obj);

  if (data.type === "group" && obj instanceof Group) {
    return { ...data, ...transform, props: { children: obj.getObjects().map(readLayer) } };
  }
  if (data.type === "text" && obj instanceof Textbox) {
    // Corner-scaling text scales the font; side handles change the width (already in transform).
    const fontScale = absoluteScale(obj).y;
    const fontSize = round(obj.fontSize * fontScale);
    return {
      ...data,
      ...transform,
      props: {
        ...data.props,
        content: obj.text,
        fontSize,
        letterSpacing: round(((obj.charSpacing * obj.fontSize) / 1000) * fontScale),
        stroke: data.props.stroke ? { ...data.props.stroke, width: round(obj.strokeWidth * fontScale) } : null,
      },
    };
  }
  return { ...data, ...transform };
}

/** Text height is measured by the canvas, so it is ignored when comparing layers. */
export function comparable(layer: Layer): Layer {
  if (layer.type === "text") return { ...layer, height: 0 };
  if (layer.type === "group") return { ...layer, props: { children: layer.props.children.map(comparable) } };
  return layer;
}
