/**
 * AI Studio catalog: every self-hosted AI tool, grouped as in docs/ADVANCED_FEATURES.md and planned in
 * docs/SELF_HOSTED_AI.md. Our own names (no Canva/Adobe names). A tool is enabled once its batch lands.
 */
import type { Tier } from "./types";

export type ToolGroup = "remove" | "generate" | "enhance" | "select" | "text" | "design";

export const TOOL_GROUPS: readonly { id: ToolGroup; label: string }[] = [
  { id: "remove", label: "Remove" },
  { id: "generate", label: "Generate" },
  { id: "enhance", label: "Enhance" },
  { id: "select", label: "Select" },
  { id: "text", label: "Text" },
  { id: "design", label: "Design" },
];

export type ToolStatus = "planned" | "ready";

export interface AITool {
  id: string;
  name: string;
  group: ToolGroup;
  description: string;
  /** Section of docs/SELF_HOSTED_AI.md. */
  section: string;
  /** Build batch (S1–S6) that delivers it. */
  batch: string;
  tiers: readonly Tier[];
  /** Registry model ids the "best" / "generate" tiers use. */
  models: readonly string[];
  status: ToolStatus;
}

export const AI_TOOLS: readonly AITool[] = [
  // Remove
  { id: "bg-remove", name: "Background Remover", group: "remove", description: "Cut out the subject with clean hair edges.", section: "2.1", batch: "S1", tiers: ["fast", "best"], models: ["birefnet-lite-fp32"], status: "ready" },
  { id: "object-erase", name: "Object Eraser", group: "remove", description: "Brush over anything and fill it naturally.", section: "2.2", batch: "S1", tiers: ["fast", "best"], models: ["lama"], status: "ready" },
  { id: "text-remove", name: "Text Remover", group: "remove", description: "Erase text from your own images.", section: "2.14", batch: "S5", tiers: ["best"], models: ["lama"], status: "planned" },
  // Generate
  { id: "expand", name: "Expand Image", group: "generate", description: "Grow the canvas to any ratio and fill the new area.", section: "2.3", batch: "S2", tiers: ["fast", "best", "generate"], models: ["lama"], status: "ready" },
  { id: "object-swap", name: "Object Swap", group: "generate", description: "Replace an object with another image or a prompt.", section: "2.4", batch: "S2", tiers: ["fast", "best", "generate"], models: ["sam2.1-tiny", "lama"], status: "ready" },
  { id: "bg-studio", name: "Background Studio", group: "generate", description: "New backgrounds with matching light and shadow.", section: "2.5", batch: "S2", tiers: ["fast", "best", "generate"], models: [], status: "ready" },
  { id: "recolor", name: "Recolor Object", group: "generate", description: "Change an object's colour, keep its shading.", section: "2.4", batch: "S2", tiers: ["fast"], models: [], status: "ready" },
  { id: "text-to-image", name: "Text to Image", group: "generate", description: "Create an image from a prompt on our own server.", section: "2.6", batch: "S6", tiers: ["generate"], models: [], status: "planned" },
  // Enhance
  { id: "upscale", name: "Upscale", group: "enhance", description: "2x / 4x sharper enlargement.", section: "2.7", batch: "S3", tiers: ["fast", "best"], models: ["realesr-general-x4v3"], status: "ready" },
  { id: "face-swap", name: "Face Swap", group: "enhance", description: "Blend two consenting, front-facing portraits on your own device.", section: "2.8", batch: "S3", tiers: ["best"], models: ["yunet-face"], status: "ready" },
  { id: "face-retouch", name: "Face Retouch", group: "enhance", description: "Smooth skin, whiten teeth, brighten eyes.", section: "2.8", batch: "S3", tiers: ["fast", "best"], models: ["yunet-face"], status: "ready" },
  { id: "portrait-blur", name: "Portrait Blur", group: "enhance", description: "Depth-aware background blur and bokeh.", section: "2.10", batch: "S3", tiers: ["fast", "best"], models: ["u2netp", "depth-anything-v2-small"], status: "ready" },
  { id: "sky-replace", name: "Sky Replace", group: "enhance", description: "Swap the sky and relight the scene.", section: "2.12", batch: "S3", tiers: ["fast"], models: [], status: "ready" },
  { id: "restore", name: "Enhance & Restore", group: "enhance", description: "Auto colour, denoise, low-light fix, sharpen.", section: "2.13", batch: "S3", tiers: ["fast"], models: [], status: "ready" },
  // Select
  { id: "select-subject", name: "Select Subject", group: "select", description: "One click selects the main subject.", section: "2.11", batch: "S1", tiers: ["fast", "best"], models: ["u2netp", "birefnet-lite-fp32"], status: "ready" },
  { id: "click-select", name: "Click Select", group: "select", description: "Click an object to select it.", section: "2.11", batch: "S1", tiers: ["best"], models: ["sam2.1-tiny"], status: "ready" },
  { id: "magic-wand", name: "Color Select", group: "select", description: "Select similar colors (magic wand, color range).", section: "2.11", batch: "S1", tiers: ["fast"], models: [], status: "ready" },
  // Text
  { id: "grab-text", name: "Grab Text", group: "text", description: "Turn text in a photo into editable text.", section: "2.14", batch: "S5", tiers: ["best"], models: [], status: "planned" },
  { id: "write", name: "Write with AI", group: "text", description: "Captions and copy from a local open model.", section: "2.20", batch: "S5", tiers: ["best"], models: [], status: "planned" },
  // Design
  { id: "reshape", name: "Reshape & Morph", group: "design", description: "Liquify, face-aware reshape, morph animation.", section: "2.9", batch: "S4", tiers: ["fast"], models: ["mediapipe-face-landmarker"], status: "planned" },
  { id: "trace", name: "Image Trace", group: "design", description: "Convert images to editable vectors.", section: "2.15", batch: "S4", tiers: ["fast"], models: [], status: "planned" },
  { id: "smart-crop", name: "Smart Crop", group: "design", description: "Crop to any ratio around what matters.", section: "2.17", batch: "S3", tiers: ["fast", "best"], models: ["u2netp", "yunet-face"], status: "ready" },
  { id: "content-scale", name: "Content-Aware Scale", group: "design", description: "Make an image narrower without squashing people.", section: "2.17", batch: "S3", tiers: ["fast", "best"], models: ["u2netp"], status: "ready" },
  { id: "product-photo", name: "Product Photo", group: "design", description: "Shadows, studio backdrop and marketplace sizes.", section: "2.18", batch: "S2", tiers: ["fast", "best"], models: ["birefnet-lite-fp32"], status: "ready" },
  { id: "mockups", name: "Mockups", group: "design", description: "Place your design on our own mockup photos.", section: "2.19", batch: "S4", tiers: ["fast"], models: [], status: "planned" },
];

export function toolsInGroup(group: ToolGroup): AITool[] {
  return AI_TOOLS.filter((t) => t.group === group);
}
