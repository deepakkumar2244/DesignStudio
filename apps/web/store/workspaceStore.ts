import { create } from "zustand";

/**
 * Workspace UI state that is not part of the design and not undoable: the active canvas tool,
 * which tool dialog is open, the right-side panels and the command palette.
 */

export type CanvasTool = "select" | "hand";

/** A full-screen tool dialog working on one image layer. */
export type WorkspaceDialog =
  | { kind: "ai"; toolId: string; layerId: string }
  | { kind: "crop"; layerId: string }
  | { kind: "retouch"; tool: RetouchToolId; layerId: string };

export type RetouchToolId = "clone" | "heal" | "dodge" | "burn" | "sponge" | "sharpen";

export type RightTab = "properties" | "adjust" | "effects";

/** "auto": shown on wide screens only (CSS). "open"/"closed": the user's choice. */
export type LayersColumnMode = "auto" | "open" | "closed";

interface WorkspaceState {
  tool: CanvasTool;
  dialog: WorkspaceDialog | null;
  rightTab: RightTab;
  layersColumn: LayersColumnMode;
  commandOpen: boolean;
  shortcutsOpen: boolean;
  exportOpen: boolean;
  focusMode: boolean;
  propertiesCollapsed: boolean;
  /** A short message shown as a toast (errors from quick actions). */
  notice: string | null;
  setTool: (tool: CanvasTool) => void;
  openDialog: (dialog: WorkspaceDialog) => void;
  closeDialog: () => void;
  setRightTab: (tab: RightTab) => void;
  /** Toggles the layers column; `visibleNow` says whether it is currently visible because of the screen width. */
  toggleLayersColumn: (visibleNow: boolean) => void;
  setCommandOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setFocusMode: (focus: boolean) => void;
  setPropertiesCollapsed: (collapsed: boolean) => void;
  setNotice: (notice: string | null) => void;
}

export const useWorkspaceStore = create<WorkspaceState>()((set) => ({
  tool: "select",
  dialog: null,
  rightTab: "properties",
  layersColumn: "auto",
  commandOpen: false,
  shortcutsOpen: false,
  exportOpen: false,
  focusMode: false,
  propertiesCollapsed: false,
  notice: null,
  setTool: (tool) => set({ tool }),
  openDialog: (dialog) => set({ dialog, commandOpen: false }),
  closeDialog: () => set({ dialog: null }),
  setRightTab: (rightTab) => set({ rightTab }),
  toggleLayersColumn: (visibleNow) => set({ layersColumn: visibleNow ? "closed" : "open" }),
  setCommandOpen: (commandOpen) => set({ commandOpen }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen, commandOpen: false }),
  setExportOpen: (exportOpen) => set({ exportOpen, commandOpen: false }),
  setFocusMode: (focusMode) => set({ focusMode }),
  setPropertiesCollapsed: (propertiesCollapsed) => set({ propertiesCollapsed }),
  setNotice: (notice) => set({ notice }),
}));
