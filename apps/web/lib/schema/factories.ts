import { DEFAULT_FONT } from "@/lib/fonts/googleFonts";
import {
  createId,
  type ImageLayer,
  type LayerBase,
  type ShapeKind,
  type ShapeLayer,
  type ShapeProps,
  type TextLayer,
  type TextProps,
} from "./project";

/** Default base fields for a new layer. */
export function createLayerBase(overrides: Partial<LayerBase> = {}): LayerBase {
  return {
    id: createId(),
    name: "Layer",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    blendMode: "normal",
    adjustments: [],
    mask: null,
    ...overrides,
  };
}

export interface CreateShapeLayerOptions extends Partial<LayerBase> {
  props?: Partial<ShapeProps>;
}

export function createShapeLayer({ props, ...base }: CreateShapeLayerOptions = {}): ShapeLayer {
  return {
    ...createLayerBase({ name: "Shape", ...base }),
    type: "shape",
    props: {
      kind: "rect",
      fill: "#8b5cf6",
      stroke: null,
      radius: 0,
      ...props,
    },
  };
}

const SHAPE_NAMES: Record<ShapeKind, string> = {
  rect: "Rectangle",
  circle: "Circle",
  triangle: "Triangle",
  line: "Line",
  arrow: "Arrow",
  star: "Star",
};

/** A shape of `kind` sized relative to the page and centred on it. */
export function createDefaultShape(kind: ShapeKind, page: { width: number; height: number }, index = 1): ShapeLayer {
  const size = Math.round(Math.min(page.width, page.height) * 0.3);
  const stroke = Math.max(2, Math.round(size / 40));
  const box =
    kind === "line"
      ? { width: size, height: stroke }
      : kind === "arrow"
        ? { width: size, height: Math.round(size / 4) }
        : { width: size, height: size };
  const props: Partial<ShapeProps> =
    kind === "line" || kind === "arrow"
      ? { kind, fill: "transparent", stroke: { color: "#1f2937", width: stroke } }
      : kind === "star"
        ? { kind, fill: "#f59e0b" }
        : kind === "circle"
          ? { kind, fill: "#06b6d4" }
          : kind === "triangle"
            ? { kind, fill: "#22c55e" }
            : { kind, fill: "#8b5cf6" };
  return createShapeLayer({
    name: `${SHAPE_NAMES[kind]} ${index}`,
    x: Math.round((page.width - box.width) / 2),
    y: Math.round((page.height - box.height) / 2),
    ...box,
    props,
  });
}

export interface CreateTextLayerOptions extends Partial<LayerBase> {
  props?: Partial<TextProps>;
}

export function createTextLayer({ props, ...base }: CreateTextLayerOptions = {}): TextLayer {
  const fontSize = props?.fontSize ?? 48;
  const lineHeight = props?.lineHeight ?? 1.2;
  const lines = (props?.content ?? "Text").split("\n").length;
  return {
    // Height is an estimate; the canvas measures the real text height.
    ...createLayerBase({ name: "Text", width: 400, height: Math.round(fontSize * lineHeight * lines), ...base }),
    type: "text",
    props: {
      content: "Text",
      fontFamily: DEFAULT_FONT,
      fontSize,
      fontWeight: 400,
      fontStyle: "normal",
      underline: false,
      fill: "#111827",
      textAlign: "left",
      letterSpacing: 0,
      lineHeight,
      stroke: null,
      shadow: null,
      curve: 0,
      ...props,
    },
  };
}

export type TextPreset = "heading" | "subheading" | "body";

const TEXT_PRESETS: Record<TextPreset, { content: string; scale: number; fontWeight: number }> = {
  heading: { content: "Add a heading", scale: 0.08, fontWeight: 700 },
  subheading: { content: "Add a subheading", scale: 0.05, fontWeight: 600 },
  body: { content: "Add a little bit of body text", scale: 0.03, fontWeight: 400 },
};

/** A text preset sized for the page and centred on it. */
export function createPresetText(preset: TextPreset, page: { width: number; height: number }): TextLayer {
  const { content, scale, fontWeight } = TEXT_PRESETS[preset];
  const fontSize = Math.max(12, Math.round(Math.min(page.width, page.height) * scale));
  const width = Math.round(page.width * 0.7);
  const height = Math.round(fontSize * 1.2);
  return createTextLayer({
    name: content.replace(/^Add (a |a little bit of )?/, "").replace(/^./, (c) => c.toUpperCase()),
    x: Math.round((page.width - width) / 2),
    y: Math.round((page.height - height) / 2),
    width,
    height,
    props: { content, fontSize, fontWeight, textAlign: "center" },
  });
}

export interface ImageLayerSource {
  assetId: string;
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  name?: string;
}

/** An image fitted inside 80% of the page, centred on `center` (default: page centre). */
export function createImageLayer(
  source: ImageLayerSource,
  page: { width: number; height: number },
  center?: { x: number; y: number },
): ImageLayer {
  const fit = Math.min(1, (page.width * 0.8) / source.naturalWidth, (page.height * 0.8) / source.naturalHeight);
  const width = Math.round(source.naturalWidth * fit * 100) / 100;
  const height = Math.round(source.naturalHeight * fit * 100) / 100;
  const c = center ?? { x: page.width / 2, y: page.height / 2 };
  return {
    ...createLayerBase({
      name: source.name ?? "Image",
      x: Math.round((c.x - width / 2) * 100) / 100,
      y: Math.round((c.y - height / 2) * 100) / 100,
      width,
      height,
    }),
    type: "image",
    props: {
      assetId: source.assetId,
      src: source.src,
      naturalWidth: source.naturalWidth,
      naturalHeight: source.naturalHeight,
      crop: null,
      flipX: false,
      flipY: false,
    },
  };
}
