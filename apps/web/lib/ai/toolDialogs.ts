/**
 * How each ready AI tool opens in the shared AI dialog: which server task it runs, whether it needs a
 * mask, its options (sent as params) and what the result layer is called.
 */
import type { JsonValue } from "./types";

export type ToolControl =
  | { kind: "select"; key: string; label: string; default: string; options: readonly { value: string; label: string }[] }
  | { kind: "range"; key: string; label: string; default: number; min: number; max: number; step?: number }
  | { kind: "toggle"; key: string; label: string; default: boolean; required?: boolean }
  | { kind: "color"; key: string; label: string; default: string }
  /** A second image the user uploads (sent as the job's reference, not in params). */
  | { kind: "image"; key: "reference"; label: string };

export interface ToolDialogConfig {
  /** Server pipeline (also used to read which tiers are available). */
  task: string;
  title: string;
  mask: "required" | "optional" | "none";
  maskHint?: string;
  resultLabel: string;
  controls?: readonly ToolControl[];
  /** "cutout": no server job; the selection is cut out of the original in the browser. */
  local?: "cutout";
  /** Offer restore/erase brushes on a transparent result. */
  refine?: boolean;
  initialTool?: "brush" | "wand" | "click";
  autoSubject?: boolean;
}

export const TOOL_DIALOGS: Readonly<Record<string, ToolDialogConfig>> = {
  "bg-remove": {
    task: "bg-remove",
    title: "Background Remover",
    mask: "optional",
    maskHint: "Optional: if the wrong thing is kept, paint over the subject (or use Subject / Click) to guide it.",
    resultLabel: "cutout",
    refine: true,
    controls: [
      {
        kind: "select",
        key: "background",
        label: "New background",
        default: "transparent",
        options: [
          { value: "transparent", label: "Transparent" },
          { value: "#ffffff", label: "White" },
          { value: "#000000", label: "Black" },
          { value: "#f1f5f9", label: "Light grey" },
          { value: "blur", label: "Blurred original" },
        ],
      },
      { kind: "range", key: "edgeSoftness", label: "Edge softness", default: 0, min: 0, max: 10, step: 0.5 },
      { kind: "toggle", key: "cleanEdges", label: "Clean edge colours", default: true },
    ],
  },
  "object-erase": {
    task: "object-erase",
    title: "Object Eraser",
    mask: "required",
    maskHint: "Paint over what you want to remove (or select it with Click / Color).",
    resultLabel: "erased",
    controls: [{ kind: "range", key: "spread", label: "Cover edges and shadow", default: 6, min: 0, max: 30, step: 1 }],
  },
  expand: {
    task: "expand",
    title: "Expand Image",
    mask: "none",
    resultLabel: "expanded",
    controls: [
      {
        kind: "select",
        key: "ratio",
        label: "New shape",
        default: "1:1",
        options: [
          { value: "1:1", label: "Square 1:1" },
          { value: "4:5", label: "Portrait 4:5" },
          { value: "9:16", label: "Story 9:16" },
          { value: "16:9", label: "Wide 16:9" },
          { value: "3:2", label: "Photo 3:2" },
          { value: "keep", label: "Same shape (zoom out)" },
        ],
      },
      { kind: "range", key: "grow", label: "Zoom out", default: 0, min: 0, max: 1, step: 0.05 },
      {
        kind: "select",
        key: "anchor",
        label: "Keep the photo at",
        default: "center",
        options: [
          { value: "center", label: "Centre" },
          { value: "top", label: "Top" },
          { value: "bottom", label: "Bottom" },
          { value: "left", label: "Left" },
          { value: "right", label: "Right" },
        ],
      },
    ],
  },
  "object-swap": {
    task: "object-swap",
    title: "Object Swap",
    mask: "required",
    maskHint: "Select the object to replace (Click works best), then choose the new image.",
    resultLabel: "swapped",
    controls: [
      { kind: "image", key: "reference", label: "Replace with" },
      {
        kind: "select",
        key: "fit",
        label: "Fit",
        default: "contain",
        options: [
          { value: "contain", label: "Fit inside" },
          { value: "cover", label: "Fill the area" },
          { value: "stretch", label: "Stretch" },
        ],
      },
      { kind: "range", key: "scale", label: "Size", default: 1, min: 0.5, max: 1.5, step: 0.05 },
      { kind: "range", key: "harmonize", label: "Match colours", default: 0.6, min: 0, max: 1, step: 0.05 },
      {
        kind: "select",
        key: "shadow",
        label: "Shadow",
        default: "contact",
        options: [
          { value: "contact", label: "Contact" },
          { value: "cast", label: "Cast (from the light)" },
          { value: "none", label: "None" },
        ],
      },
    ],
  },
  recolor: {
    task: "color-swap",
    title: "Recolor Object",
    mask: "required",
    maskHint: "Select the object to recolour. Its shading and texture are kept.",
    resultLabel: "recolored",
    controls: [
      { kind: "color", key: "color", label: "New colour", default: "#e11d48" },
      { kind: "range", key: "lightness", label: "Match lightness", default: 0.4, min: 0, max: 1, step: 0.05 },
      { kind: "range", key: "strength", label: "Strength", default: 1, min: 0, max: 1, step: 0.05 },
      { kind: "toggle", key: "keepTexture", label: "Keep colour texture", default: true },
    ],
  },
  "bg-studio": {
    task: "bg-studio",
    title: "Background Studio",
    mask: "optional",
    maskHint: "Optional: paint over the subject if the wrong thing is kept.",
    resultLabel: "new background",
    controls: [
      {
        kind: "select",
        key: "style",
        label: "Background",
        default: "studio",
        options: [
          { value: "studio", label: "Studio sweep" },
          { value: "radial", label: "Radial light" },
          { value: "bokeh", label: "Bokeh lights" },
          { value: "noise", label: "Soft texture" },
          { value: "dots", label: "Dots" },
          { value: "stripes", label: "Stripes" },
          { value: "color", label: "Plain colour" },
          { value: "blur", label: "Blurred original" },
        ],
      },
      { kind: "color", key: "color1", label: "Colour 1", default: "#f1f5f9" },
      { kind: "color", key: "color2", label: "Colour 2", default: "#94a3b8" },
      {
        kind: "select",
        key: "shadow",
        label: "Shadow",
        default: "contact",
        options: [
          { value: "contact", label: "Contact" },
          { value: "cast", label: "Cast" },
          { value: "floating", label: "Floating" },
          { value: "none", label: "None" },
        ],
      },
      { kind: "toggle", key: "reflection", label: "Glossy reflection", default: false },
      { kind: "range", key: "harmonize", label: "Match colours", default: 0.3, min: 0, max: 1, step: 0.05 },
    ],
  },
  "product-photo": {
    task: "product-photo",
    title: "Product Photo",
    mask: "optional",
    maskHint: "The product is cut out and centred on a marketplace-ready canvas.",
    resultLabel: "product",
    controls: [
      {
        kind: "select",
        key: "backdrop",
        label: "Backdrop",
        default: "white",
        options: [
          { value: "white", label: "Pure white (marketplaces)" },
          { value: "studio", label: "Studio grey" },
          { value: "transparent", label: "Transparent" },
        ],
      },
      {
        kind: "select",
        key: "ratio",
        label: "Shape",
        default: "1:1",
        options: [
          { value: "1:1", label: "Square 1:1" },
          { value: "4:5", label: "Portrait 4:5" },
          { value: "3:4", label: "Portrait 3:4" },
        ],
      },
      { kind: "range", key: "size", label: "Width (px)", default: 2000, min: 500, max: 4000, step: 100 },
      { kind: "range", key: "padding", label: "Padding", default: 0.1, min: 0, max: 0.3, step: 0.01 },
      {
        kind: "select",
        key: "shadow",
        label: "Shadow",
        default: "contact",
        options: [
          { value: "contact", label: "Contact" },
          { value: "floating", label: "Floating" },
          { value: "none", label: "None" },
        ],
      },
      { kind: "toggle", key: "reflection", label: "Reflection", default: false },
    ],
  },
  "select-subject": {
    task: "select-subject",
    title: "Select Subject",
    mask: "required",
    maskHint: "The subject is selected automatically. Fix it with the brushes, then cut it out.",
    resultLabel: "selection",
    local: "cutout",
    autoSubject: true,
  },
  "click-select": {
    task: "select-click",
    title: "Click Select",
    mask: "required",
    maskHint: "Click an object to select it. Click again to add parts; switch to Remove to exclude parts.",
    resultLabel: "selection",
    local: "cutout",
    initialTool: "click",
  },
  "magic-wand": {
    task: "select-click",
    title: "Color Select",
    mask: "required",
    maskHint: "Click a color to select similar pixels. Turn off “Connected only” to select that color everywhere.",
    resultLabel: "selection",
    local: "cutout",
    initialTool: "wand",
  },
  upscale: {
    task: "upscale",
    title: "Upscale",
    mask: "none",
    resultLabel: "upscaled",
    controls: [
      {
        kind: "select",
        key: "scale",
        label: "Enlarge",
        default: "2",
        options: [
          { value: "2", label: "2x" },
          { value: "4", label: "4x" },
        ],
      },
    ],
  },
  restore: {
    task: "restore",
    title: "Enhance & Restore",
    mask: "none",
    resultLabel: "enhanced",
    controls: [
      {
        kind: "select",
        key: "mode",
        label: "Fix",
        default: "auto",
        options: [
          { value: "auto", label: "Auto colour & contrast" },
          { value: "denoise", label: "Remove noise" },
          { value: "low-light", label: "Brighten a dark photo" },
          { value: "sharpen", label: "Sharpen" },
        ],
      },
      { kind: "range", key: "amount", label: "Amount", default: 0.6, min: 0, max: 1, step: 0.05 },
    ],
  },
  "sky-replace": {
    task: "sky-replace",
    title: "Sky Replace",
    mask: "optional",
    maskHint: "The sky is found automatically. If it misses, paint over the sky.",
    resultLabel: "new sky",
    controls: [
      {
        kind: "select",
        key: "sky",
        label: "Sky",
        default: "blue",
        options: [
          { value: "blue", label: "Clear blue" },
          { value: "golden", label: "Golden hour" },
          { value: "sunset", label: "Sunset" },
          { value: "dusk", label: "Dusk" },
          { value: "overcast", label: "Overcast" },
        ],
      },
      { kind: "range", key: "relight", label: "Match the light", default: 0.5, min: 0, max: 1, step: 0.05 },
    ],
  },
  "portrait-blur": {
    task: "portrait-blur",
    title: "Portrait Blur",
    mask: "optional",
    maskHint: "The subject is found automatically. Paint over it to choose what stays sharp.",
    resultLabel: "portrait",
    controls: [
      { kind: "range", key: "blur", label: "Blur", default: 0.5, min: 0, max: 1, step: 0.05 },
      { kind: "range", key: "highlights", label: "Bokeh highlights", default: 0.4, min: 0, max: 1, step: 0.05 },
      {
        kind: "select",
        key: "focus",
        label: "Focus on",
        default: "subject",
        options: [
          { value: "subject", label: "The subject" },
          { value: "near", label: "Near things (Best)" },
          { value: "far", label: "Far things (Best)" },
        ],
      },
      { kind: "range", key: "fog", label: "Depth fog (Best)", default: 0, min: 0, max: 1, step: 0.05 },
    ],
  },
  "face-swap": {
    task: "face-swap",
    title: "Face Swap",
    mask: "none",
    resultLabel: "face swap",
    controls: [
      { kind: "image", key: "reference", label: "Source portrait (one front-facing face)" },
      { kind: "range", key: "harmonize", label: "Match target colours", default: 0.55, min: 0, max: 1, step: 0.05 },
      { kind: "toggle", key: "permissionConfirmed", label: "I have permission from everyone pictured", default: false, required: true },
    ],
  },
  "face-retouch": {
    task: "face-retouch",
    title: "Face Retouch",
    mask: "optional",
    maskHint: "Faces are found automatically (Best). Paint to limit the retouch to an area.",
    resultLabel: "retouched",
    controls: [
      { kind: "range", key: "smooth", label: "Smooth skin", default: 0.5, min: 0, max: 1, step: 0.05 },
      { kind: "range", key: "eyes", label: "Brighten eyes (Best)", default: 0.3, min: 0, max: 1, step: 0.05 },
      { kind: "range", key: "teeth", label: "Whiten teeth (Best)", default: 0.3, min: 0, max: 1, step: 0.05 },
    ],
  },
  "smart-crop": {
    task: "smart-crop",
    title: "Smart Crop",
    mask: "optional",
    maskHint: "Optional: paint over what must stay in the crop.",
    resultLabel: "cropped",
    controls: [
      {
        kind: "select",
        key: "ratio",
        label: "Shape",
        default: "1:1",
        options: [
          { value: "1:1", label: "Square 1:1" },
          { value: "4:5", label: "Portrait 4:5" },
          { value: "9:16", label: "Story 9:16" },
          { value: "16:9", label: "Wide 16:9" },
          { value: "3:2", label: "Photo 3:2" },
          { value: "2:3", label: "Photo 2:3" },
        ],
      },
    ],
  },
  "content-scale": {
    task: "content-aware-scale",
    title: "Content-Aware Scale",
    mask: "optional",
    maskHint: "People and the subject are protected. Paint over anything else that must keep its shape.",
    resultLabel: "rescaled",
    controls: [
      { kind: "range", key: "width", label: "Width", default: 0.8, min: 0.5, max: 1, step: 0.05 },
      { kind: "range", key: "height", label: "Height", default: 1, min: 0.5, max: 1, step: 0.05 },
    ],
  },
};

export function defaultParams(controls: readonly ToolControl[] = []): Record<string, JsonValue> {
  return Object.fromEntries(controls.flatMap((c) => (c.kind === "image" ? [] : [[c.key, c.default]])));
}
