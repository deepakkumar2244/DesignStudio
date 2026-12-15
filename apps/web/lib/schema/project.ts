/**
 * Project JSON schema (spec section 5).
 *
 * A design is stored as a JSON scene graph, never as a flattened image.
 * Every load and save must go through `parseProject` / `safeParseProject`.
 */
import { z } from "zod";

export const PROJECT_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const idSchema = z.string().min(1);

/** `#rgb`, `#rrggbb`, `#rrggbbaa` or `transparent`. */
export const colorSchema = z.union([
  z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Expected a hex color"),
  z.literal("transparent"),
]);
export type Color = z.infer<typeof colorSchema>;

export const blendModeSchema = z.enum([
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
]);
export type BlendMode = z.infer<typeof blendModeSchema>;

export const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
});
export type Rect = z.infer<typeof rectSchema>;

// ---------------------------------------------------------------------------
// Adjustments (non-destructive image edits, applied in order)
// ---------------------------------------------------------------------------

export const basicAdjustmentOpSchema = z.enum([
  "brightness",
  "contrast",
  "saturation",
  "exposure",
  "temperature",
  "tint",
  "vibrance",
  "highlights",
  "shadows",
  "whites",
  "blacks",
  /** 0..1 (unsharp mask). */
  "sharpen",
  /** Local contrast, -1..1. */
  "clarity",
]);
export type BasicAdjustmentOp = z.infer<typeof basicAdjustmentOpSchema>;

/** Basic slider adjustment. `value` is normalised to -1..1 (0 = no change). */
export const basicAdjustmentSchema = z.object({
  op: basicAdjustmentOpSchema,
  value: z.number().min(-1).max(1),
});

/** Filter preset (LUT). `intensity` 0..1. */
export const presetAdjustmentSchema = z.object({
  op: z.literal("preset"),
  presetId: idSchema,
  intensity: z.number().min(0).max(1),
});

const unit = z.number().min(0).max(1);
const signedUnit = z.number().min(-1).max(1);
const hex6 = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Expected #rrggbb");

/** Curve control point [input, output], both 0..1. */
export const curvePointSchema = z.tuple([unit, unit]);
export type CurvePoint = z.infer<typeof curvePointSchema>;
const curveSchema = z.array(curvePointSchema).min(2).max(16);

/** Tone curves: master (rgb) then the red/green/blue channels. */
export const curvesAdjustmentSchema = z.object({
  op: z.literal("curves"),
  rgb: curveSchema,
  red: curveSchema,
  green: curveSchema,
  blue: curveSchema,
});
export type CurvesAdjustment = z.infer<typeof curvesAdjustmentSchema>;
export type CurveChannel = "rgb" | "red" | "green" | "blue";

/** Levels on the master channel. Input/output points are 0..1, gamma 0.1..9.99. */
export const levelsAdjustmentSchema = z.object({
  op: z.literal("levels"),
  inBlack: unit,
  inWhite: unit,
  gamma: z.number().min(0.1).max(9.99),
  outBlack: unit,
  outWhite: unit,
});
export type LevelsAdjustment = z.infer<typeof levelsAdjustmentSchema>;

export const HSL_RANGES = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;
export type HslRange = (typeof HSL_RANGES)[number];
const hslShiftSchema = z.object({ hue: signedUnit, saturation: signedUnit, lightness: signedUnit });
export type HslShift = z.infer<typeof hslShiftSchema>;

/** Per-colour hue / saturation / lightness shifts (8 hue ranges). */
export const hslAdjustmentSchema = z.object({
  op: z.literal("hsl"),
  ranges: z.object({
    red: hslShiftSchema,
    orange: hslShiftSchema,
    yellow: hslShiftSchema,
    green: hslShiftSchema,
    aqua: hslShiftSchema,
    blue: hslShiftSchema,
    purple: hslShiftSchema,
    magenta: hslShiftSchema,
  }),
});
export type HslAdjustment = z.infer<typeof hslAdjustmentSchema>;

/** Split toning: tint shadows and highlights with different hues. */
export const splitToneAdjustmentSchema = z.object({
  op: z.literal("split-tone"),
  shadowHue: z.number().min(0).max(360),
  shadowSaturation: unit,
  highlightHue: z.number().min(0).max(360),
  highlightSaturation: unit,
  /** −1 favours shadows, +1 favours highlights. */
  balance: signedUnit,
});
export type SplitToneAdjustment = z.infer<typeof splitToneAdjustmentSchema>;

/** Maps brightness onto a two-colour gradient. */
export const duotoneAdjustmentSchema = z.object({
  op: z.literal("duotone"),
  shadow: hex6,
  highlight: hex6,
  intensity: unit,
});
export type DuotoneAdjustment = z.infer<typeof duotoneAdjustmentSchema>;

/** Imported .cube 3D LUT; the file is stored as an asset. */
export const lutAdjustmentSchema = z.object({
  op: z.literal("lut"),
  assetId: idSchema,
  name: z.string(),
  intensity: unit,
});
export type LutAdjustment = z.infer<typeof lutAdjustmentSchema>;

export const blurKindSchema = z.enum(["gaussian", "motion", "tilt-shift"]);
export type BlurKind = z.infer<typeof blurKindSchema>;

/** Blur. Sizes are relative to the image, so previews and exports match. */
export const blurAdjustmentSchema = z.object({
  op: z.literal("blur"),
  kind: blurKindSchema,
  /** 0..1 → radius up to 5% of the image's shorter side. */
  amount: unit,
  /** Motion direction, degrees. */
  angle: z.number().min(0).max(360),
  /** Tilt-shift: vertical centre of the sharp band, 0 (top) .. 1 (bottom). */
  position: unit,
  /** Tilt-shift: height of the sharp band, relative to the image height. */
  size: unit,
});
export type BlurAdjustment = z.infer<typeof blurAdjustmentSchema>;

export const vignetteAdjustmentSchema = z.object({
  op: z.literal("vignette"),
  /** Negative darkens the corners, positive lightens them. */
  amount: signedUnit,
  /** Size of the untouched centre. */
  size: unit,
  feather: unit,
});
export type VignetteAdjustment = z.infer<typeof vignetteAdjustmentSchema>;

export const grainAdjustmentSchema = z.object({
  op: z.literal("grain"),
  amount: unit,
  size: unit,
});
export type GrainAdjustment = z.infer<typeof grainAdjustmentSchema>;

export const artStyleSchema = z.enum(["sketch", "oil", "cartoon", "watercolor", "posterize", "pixelate"]);
export type ArtStyle = z.infer<typeof artStyleSchema>;

/** Algorithmic art filters (no AI model). */
export const artAdjustmentSchema = z.object({
  op: z.literal("art"),
  style: artStyleSchema,
  strength: unit,
});
export type ArtAdjustment = z.infer<typeof artAdjustmentSchema>;

export const adjustmentSchema = z.union([
  basicAdjustmentSchema,
  presetAdjustmentSchema,
  curvesAdjustmentSchema,
  levelsAdjustmentSchema,
  hslAdjustmentSchema,
  splitToneAdjustmentSchema,
  duotoneAdjustmentSchema,
  lutAdjustmentSchema,
  blurAdjustmentSchema,
  vignetteAdjustmentSchema,
  grainAdjustmentSchema,
  artAdjustmentSchema,
]);
export type Adjustment = z.infer<typeof adjustmentSchema>;
export type AdjustmentOp = Adjustment["op"];

// ---------------------------------------------------------------------------
// Masks (Phase 4; the field exists now so saved projects stay forward-compatible)
// ---------------------------------------------------------------------------

export const maskSchema = z.union([
  z.object({ type: z.literal("alpha"), assetId: idSchema, inverted: z.boolean() }),
  z.object({ type: z.literal("clip"), layerId: idSchema }),
]);
export type Mask = z.infer<typeof maskSchema>;

// ---------------------------------------------------------------------------
// Layer props, by layer type
// ---------------------------------------------------------------------------

export const strokeSchema = z.object({
  color: colorSchema,
  width: z.number().min(0),
});
export type Stroke = z.infer<typeof strokeSchema>;

export const shadowSchema = z.object({
  color: colorSchema,
  blur: z.number().min(0),
  offsetX: z.number(),
  offsetY: z.number(),
});
export type Shadow = z.infer<typeof shadowSchema>;

export const textPropsSchema = z.object({
  content: z.string(),
  fontFamily: z.string().min(1),
  fontSize: z.number().positive(),
  fontWeight: z.number().int().min(100).max(900),
  fontStyle: z.enum(["normal", "italic"]),
  underline: z.boolean(),
  fill: colorSchema,
  textAlign: z.enum(["left", "center", "right", "justify"]),
  /** Extra space between characters, in px. */
  letterSpacing: z.number(),
  /** Multiplier of font size. */
  lineHeight: z.number().positive(),
  stroke: strokeSchema.nullable(),
  shadow: shadowSchema.nullable(),
  /** Arc amount for curved text, -1..1 (0 = straight). */
  curve: z.number().min(-1).max(1),
});
export type TextProps = z.infer<typeof textPropsSchema>;

export const imagePropsSchema = z.object({
  /** Original asset. Never overwritten: edits live in `adjustments`. */
  assetId: idSchema,
  /** Where to load the original from (object URL, data URL or CDN URL). */
  src: z.string().min(1),
  naturalWidth: z.number().positive(),
  naturalHeight: z.number().positive(),
  /** Crop rectangle in the original image's pixel space. */
  crop: rectSchema.nullable(),
  flipX: z.boolean(),
  flipY: z.boolean(),
});
export type ImageProps = z.infer<typeof imagePropsSchema>;

export const shapeKindSchema = z.enum(["rect", "circle", "triangle", "line", "arrow", "star"]);
export type ShapeKind = z.infer<typeof shapeKindSchema>;

export const shapePropsSchema = z.object({
  kind: shapeKindSchema,
  fill: colorSchema,
  stroke: strokeSchema.nullable(),
  /** Corner radius (rect, triangle, star). */
  radius: z.number().min(0),
});
export type ShapeProps = z.infer<typeof shapePropsSchema>;

export const vectorPathPropsSchema = z.object({
  /** SVG path data. */
  d: z.string().min(1),
  fill: colorSchema,
  stroke: strokeSchema.nullable(),
});
export type VectorPathProps = z.infer<typeof vectorPathPropsSchema>;

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

/**
 * Geometry convention (engine-independent):
 * the layer is a `width` × `height` box whose local (0,0) corner sits at page point (`x`, `y`),
 * rotated clockwise by `rotation` degrees around that corner, i.e. transform = translate(x, y) · rotate(rotation).
 * Rotating "around the centre" in the UI just moves (x, y). Group children use page coordinates too.
 */
const layerBaseShape = {
  id: idSchema,
  name: z.string(),
  x: z.number(),
  y: z.number(),
  width: z.number().min(0),
  height: z.number().min(0),
  /** Degrees, clockwise. */
  rotation: z.number(),
  opacity: z.number().min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
  blendMode: blendModeSchema,
  adjustments: z.array(adjustmentSchema),
  mask: maskSchema.nullable(),
};

export const layerBaseSchema = z.object(layerBaseShape);
export type LayerBase = z.infer<typeof layerBaseSchema>;

export const textLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal("text"),
  props: textPropsSchema,
});
export type TextLayer = z.infer<typeof textLayerSchema>;

export const imageLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal("image"),
  props: imagePropsSchema,
});
export type ImageLayer = z.infer<typeof imageLayerSchema>;

export const shapeLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal("shape"),
  props: shapePropsSchema,
});
export type ShapeLayer = z.infer<typeof shapeLayerSchema>;

export const vectorPathLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal("vector-path"),
  props: vectorPathPropsSchema,
});
export type VectorPathLayer = z.infer<typeof vectorPathLayerSchema>;

/** Group layers are recursive, so their type is written by hand. */
export interface GroupLayer extends LayerBase {
  type: "group";
  props: { children: Layer[] };
}

export type Layer = TextLayer | ImageLayer | ShapeLayer | VectorPathLayer | GroupLayer;
export type LayerType = Layer["type"];

export const layerSchema: z.ZodType<Layer> = z.lazy(() =>
  z.union([textLayerSchema, imageLayerSchema, shapeLayerSchema, vectorPathLayerSchema, groupLayerSchema]),
);

export const groupLayerSchema: z.ZodType<GroupLayer> = z.object({
  ...layerBaseShape,
  type: z.literal("group"),
  props: z.object({ children: z.array(layerSchema) }),
});

// ---------------------------------------------------------------------------
// Pages and project
// ---------------------------------------------------------------------------

export const pageBackgroundSchema = z.union([
  z.object({ type: z.literal("color"), value: colorSchema }),
  z.object({ type: z.literal("image"), assetId: idSchema, src: z.string().min(1) }),
]);
export type PageBackground = z.infer<typeof pageBackgroundSchema>;

export const MAX_PAGE_SIZE = 10_000;

export const pageSchema = z.object({
  id: idSchema,
  width: z.number().int().positive().max(MAX_PAGE_SIZE),
  height: z.number().int().positive().max(MAX_PAGE_SIZE),
  background: pageBackgroundSchema,
  /** Bottom-most layer first. */
  layers: z.array(layerSchema),
});
export type Page = z.infer<typeof pageSchema>;

export const brandKitSchema = z.object({
  colors: z.array(colorSchema),
  fonts: z.array(z.string().min(1)),
  /** Asset ids. */
  logos: z.array(idSchema),
});
export type BrandKit = z.infer<typeof brandKitSchema>;

export const projectSchema = z.object({
  version: z.literal(PROJECT_SCHEMA_VERSION),
  id: idSchema,
  name: z.string(),
  pages: z.array(pageSchema).min(1, "A project needs at least one page"),
  brandKit: brandKitSchema,
  meta: z.object({
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  }),
});
export type Project = z.infer<typeof projectSchema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Validates unknown input (e.g. JSON from storage) and returns a typed project. Throws on invalid data. */
export function parseProject(input: unknown): Project {
  return projectSchema.parse(input);
}

export function safeParseProject(input: unknown): z.ZodSafeParseResult<Project> {
  return projectSchema.safeParse(input);
}

export function createId(): string {
  return crypto.randomUUID();
}

export interface CreateProjectOptions {
  name?: string;
  width?: number;
  height?: number;
  background?: Color;
}

/** A new, empty, valid project with one page. */
export function createProject(options: CreateProjectOptions = {}): Project {
  const now = new Date().toISOString();
  return {
    version: PROJECT_SCHEMA_VERSION,
    id: createId(),
    name: options.name ?? "Untitled design",
    pages: [
      {
        id: createId(),
        width: options.width ?? 1080,
        height: options.height ?? 1080,
        background: { type: "color", value: options.background ?? "#ffffff" },
        layers: [],
      },
    ],
    brandKit: { colors: [], fonts: [], logos: [] },
    meta: { createdAt: now, updatedAt: now },
  };
}
