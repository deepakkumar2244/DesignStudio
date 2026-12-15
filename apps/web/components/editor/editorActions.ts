"use client";

/**
 * Every quick action of the workspace in one place. The canvas toolbar, the Edit tools panel, the
 * floating selection bar and the command palette (Ctrl+K) all run these, so a tool behaves the same
 * wherever it is clicked. Design changes still go through the store (undoable commands).
 */
import {
  Copy,
  Crop,
  Expand,
  FlipHorizontal2,
  FlipVertical2,
  Hand,
  Lock,
  MousePointer2,
  MoveDiagonal2,
  Paintbrush,
  Replace,
  RotateCcw,
  RotateCw,
  Scaling,
  Scissors,
  Eraser,
  Sparkles,
  Trash2,
  WandSparkles,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";
import { ACCEPTED_IMAGE_TYPES, readImageFile } from "@/lib/assets/imageUpload";
import { TOOL_DIALOGS } from "@/lib/ai/toolDialogs";
import { autoEnhance, readImagePixels, withAutoEnhance } from "@/lib/filters/analysis";
import { rotateAroundCenter } from "@/lib/schema/geometry";
import type { ImageLayer, Layer } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

export interface ActionContext {
  selection: readonly Layer[];
  /** The selected layer when exactly one is selected. */
  layer: Layer | null;
  /** The selected layer when it is a single image. */
  image: ImageLayer | null;
}

export interface EditorAction {
  id: string;
  label: string;
  icon: LucideIcon;
  description: string;
  shortcut?: string;
  /** Extra words the command palette matches. */
  keywords?: string;
  /** null when the action can run now, otherwise the reason it cannot (shown as a tooltip). */
  blocked: (ctx: ActionContext) => string | null;
  run: (ctx: ActionContext) => void | Promise<void>;
}

export function contextFrom(state: ReturnType<typeof useEditorStore.getState>): ActionContext {
  const page = selectActivePage(state);
  const selection = page ? page.layers.filter((l) => state.selectedLayerIds.includes(l.id)) : [];
  const layer = selection.length === 1 ? (selection[0] ?? null) : null;
  return { selection, layer, image: layer?.type === "image" ? layer : null };
}

/** The action context for the current selection, re-rendering when it changes. */
export function useActionContext(): ActionContext {
  const page = useEditorStore(selectActivePage);
  const ids = useEditorStore((s) => s.selectedLayerIds);
  return useMemo(() => {
    const selection = page ? page.layers.filter((l) => ids.includes(l.id)) : [];
    const layer = selection.length === 1 ? (selection[0] ?? null) : null;
    return { selection, layer, image: layer?.type === "image" ? layer : null };
  }, [page, ids]);
}

const NEED_IMAGE = "Select one image first";
const needImage = (ctx: ActionContext) => (ctx.image ? null : NEED_IMAGE);
const needLayer = (ctx: ActionContext) => (ctx.selection.length > 0 ? null : "Select a layer first");
const needSingle = (ctx: ActionContext) =>
  !ctx.layer ? "Select one layer first" : ctx.layer.type === "group" ? "Groups are rotated with the canvas handles" : null;

function notify(message: string): void {
  useWorkspaceStore.getState().setNotice(message);
}

function rotateBy(layer: Layer, deg: number): void {
  useEditorStore
    .getState()
    .updateLayers([layer.id], (l) => rotateAroundCenter(l, (((l.rotation + deg) % 360) + 360) % 360), "Rotate");
}

function flip(image: ImageLayer, axis: "flipX" | "flipY"): void {
  useEditorStore
    .getState()
    .updateLayers([image.id], (l) => (l.type === "image" ? { ...l, props: { ...l.props, [axis]: !l.props[axis] } } : l), "Flip");
}

/** Asks for a file and swaps the picture of an image layer, keeping its place, width and edits. */
export function replaceImage(image: ImageLayer): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ACCEPTED_IMAGE_TYPES.join(",");
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    void readImageFile(file)
      .then((source) => {
        useEditorStore.getState().updateLayers(
          [image.id],
          (l) => {
            if (l.type !== "image") return l;
            const height = (l.width * source.naturalHeight) / source.naturalWidth;
            return {
              ...l,
              y: l.y + (l.height - height) / 2,
              height,
              props: { ...l.props, assetId: source.assetId, src: source.src, naturalWidth: source.naturalWidth, naturalHeight: source.naturalHeight, crop: null },
            };
          },
          "Replace image",
        );
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : "That file could not be opened."));
  };
  input.click();
}

/** One-click auto enhance: analyses the photo and writes normal, editable adjustment settings. */
export async function autoEnhanceImage(image: ImageLayer): Promise<void> {
  try {
    const pixels = await readImagePixels(image.props.src);
    const result = autoEnhance(pixels.data);
    useEditorStore
      .getState()
      .updateLayers([image.id], (l) => (l.type === "image" ? { ...l, adjustments: withAutoEnhance(l.adjustments, result) } : l), "Auto enhance");
  } catch {
    notify("Could not analyse this image.");
  }
}

function aiAction(id: string, toolId: string, label: string, icon: LucideIcon, description: string, keywords?: string): EditorAction {
  return {
    id,
    label,
    icon,
    description,
    keywords,
    blocked: (ctx) => (!TOOL_DIALOGS[toolId] ? "Coming in a later batch" : needImage(ctx)),
    run: (ctx) => {
      if (ctx.image) useWorkspaceStore.getState().openDialog({ kind: "ai", toolId, layerId: ctx.image.id });
    },
  };
}

function focusWidthField(): void {
  useEditorStore.getState().setRightPanelOpen(true);
  const workspace = useWorkspaceStore.getState();
  workspace.setRightTab("properties");
  workspace.setPropertiesCollapsed(false);
  workspace.setFocusMode(false);
  // The panel may have just opened: wait a frame for the field to exist.
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLInputElement>('aside[aria-label="Properties"] input[aria-label="W"]');
    field?.focus();
    field?.select();
  });
}

const editorActions = {
  select: {
    id: "select",
    label: "Select",
    icon: MousePointer2,
    description: "Select and move layers",
    shortcut: "V",
    blocked: () => null,
    run: () => useWorkspaceStore.getState().setTool("select"),
  },
  hand: {
    id: "hand",
    label: "Move view",
    icon: Hand,
    description: "Drag to move around the page (or hold Space)",
    shortcut: "H",
    keywords: "pan hand",
    blocked: () => null,
    run: () => useWorkspaceStore.getState().setTool("hand"),
  },
  crop: {
    id: "crop",
    label: "Crop",
    icon: Crop,
    description: "Crop the image to any shape or ratio",
    blocked: needImage,
    run: (ctx) => {
      if (ctx.image) useWorkspaceStore.getState().openDialog({ kind: "crop", layerId: ctx.image.id });
    },
  },
  resize: {
    id: "resize",
    label: "Resize",
    icon: Scaling,
    description: "Set the exact width and height",
    keywords: "size width height scale",
    blocked: needSingle,
    run: () => focusWidthField(),
  },
  rotate: {
    id: "rotate",
    label: "Rotate",
    icon: RotateCw,
    description: "Rotate 90° to the right",
    blocked: needSingle,
    run: (ctx) => {
      if (ctx.layer) rotateBy(ctx.layer, 90);
    },
  },
  rotateLeft: {
    id: "rotateLeft",
    label: "Rotate left",
    icon: RotateCcw,
    description: "Rotate 90° to the left",
    blocked: needSingle,
    run: (ctx) => {
      if (ctx.layer) rotateBy(ctx.layer, -90);
    },
  },
  flip: {
    id: "flip",
    label: "Flip",
    icon: FlipHorizontal2,
    description: "Mirror the image left to right",
    keywords: "mirror horizontal",
    blocked: needImage,
    run: (ctx) => {
      if (ctx.image) flip(ctx.image, "flipX");
    },
  },
  flipVertical: {
    id: "flipVertical",
    label: "Flip vertical",
    icon: FlipVertical2,
    description: "Mirror the image top to bottom",
    keywords: "mirror upside down",
    blocked: needImage,
    run: (ctx) => {
      if (ctx.image) flip(ctx.image, "flipY");
    },
  },
  removeBg: aiAction("removeBg", "bg-remove", "Remove BG", Scissors, "Cut out the subject with clean edges", "background remover cutout"),
  aiFill: aiAction("aiFill", "object-swap", "AI Fill", Paintbrush, "Fill a selected area with another image, blended in", "swap replace object fill"),
  magicEraser: aiAction("magicEraser", "object-erase", "Magic Eraser", Eraser, "Brush over anything to remove it", "object remove erase"),
  enhance: {
    id: "enhance",
    label: "Enhance",
    icon: WandSparkles,
    description: "Auto light and colour in one click (editable settings)",
    keywords: "auto fix improve",
    blocked: needImage,
    run: (ctx) => (ctx.image ? autoEnhanceImage(ctx.image) : undefined),
  },
  expand: aiAction("expand", "expand", "Expand", Expand, "Grow the image to any ratio and fill the new area", "outpaint extend"),
  replace: {
    id: "replace",
    label: "Replace",
    icon: Replace,
    description: "Swap the picture, keep its place and edits",
    keywords: "change image swap photo",
    blocked: needImage,
    run: (ctx) => {
      if (ctx.image) replaceImage(ctx.image);
    },
  },
  restoration: aiAction("restoration", "restore", "Restoration", Sparkles, "Denoise, fix a dark photo, sharpen", "restore denoise low light"),
  upscale: aiAction("upscale", "upscale", "Upscale", MoveDiagonal2, "2x / 4x sharper enlargement", "enlarge super resolution hd"),
  duplicate: {
    id: "duplicate",
    label: "Duplicate",
    icon: Copy,
    description: "Duplicate the selection",
    shortcut: "Ctrl+D",
    blocked: needLayer,
    run: (ctx) => useEditorStore.getState().duplicateLayers(ctx.selection.map((l) => l.id)),
  },
  lock: {
    id: "lock",
    label: "Lock",
    icon: Lock,
    description: "Lock or unlock the layer",
    blocked: (ctx) => (ctx.layer ? null : "Select one layer first"),
    run: (ctx) => {
      if (ctx.layer) useEditorStore.getState().setLayerLocked(ctx.layer.id, !ctx.layer.locked);
    },
  },
  remove: {
    id: "remove",
    label: "Delete",
    icon: Trash2,
    description: "Delete the selection",
    shortcut: "Delete",
    blocked: needLayer,
    run: (ctx) => useEditorStore.getState().removeLayers(ctx.selection.map((l) => l.id)),
  },
} satisfies Record<string, EditorAction>;

export const ACTIONS: Readonly<Record<keyof typeof editorActions, EditorAction>> = editorActions;

export type ActionId = keyof typeof ACTIONS;

/** Runs an action with the current selection; tells the user why when it cannot run. */
export function runAction(id: ActionId): void {
  const action: EditorAction = ACTIONS[id];
  const ctx = contextFrom(useEditorStore.getState());
  const reason = action.blocked(ctx);
  if (reason) {
    notify(reason);
    return;
  }
  void action.run(ctx);
}
