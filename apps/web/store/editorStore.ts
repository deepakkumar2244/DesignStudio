import { create } from "zustand";
import type { CanvasEngine, Point } from "@/lib/engine/CanvasEngine";
import { SnapshotCommand, transformLabel, type DocumentSnapshot, type DocumentTarget } from "@/lib/history/commands";
import { History } from "@/lib/history/History";
import { alignLayers, distributeLayers, type AlignMode, type DistributeAxis } from "@/lib/schema/align";
import { createLayerBase } from "@/lib/schema/factories";
import { cloneLayer, layerBounds, translateLayer, unionBounds } from "@/lib/schema/geometry";
import * as ops from "@/lib/schema/ops";
import type { ArrangeDirection } from "@/lib/schema/ops";
import { MAX_PAGE_SIZE, parseProject, type GroupLayer, type Layer, type Page, type Project } from "@/lib/schema/project";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 5;
const ZOOM_STEP = 1.25;
const FIT_PADDING = 48;

export type LeftTab = "edit" | "adjust" | "effects" | "filters" | "ai" | "text" | "elements" | "uploads" | "layers";

export interface ViewportSize {
  width: number;
  height: number;
}

export interface CommitOptions {
  /** Selection after the change (default: current selection, minus removed layers). */
  select?: readonly string[];
  /** Consecutive commits with the same key merge into one undo step (slider drags). */
  mergeKey?: string;
}

export interface EditorState {
  /** Master copy of the design. The canvas engine renders from this. */
  project: Project | null;
  activePageId: string | null;
  selectedLayerIds: string[];

  /** Undo/redo stack (max 100 steps). Read the flags below in components. */
  history: History<DocumentTarget>;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;

  /** View transform: page point p is drawn at p * zoom + pan (viewport px). */
  zoom: number;
  pan: Point;
  viewport: ViewportSize;

  /** Mounted canvas engine, if any. UI talks to the canvas only through this interface. */
  engine: CanvasEngine | null;

  leftTab: LeftTab | null;
  /**
   * "default" until the user picks a tab. In the default state the panel is only shown on
   * desktop (CSS), so phones render it closed from the very first paint.
   */
  leftTabSource: "default" | "user";
  rightPanelOpen: boolean;

  // --- project ---
  /** Validates and loads a project (e.g. from storage). Throws on invalid data. Clears history. */
  loadProject: (input: unknown) => void;

  // --- design changes: every one is an undoable command ---
  /** Low-level: applies `change` to the active page as one undoable step. */
  commit: (label: string, change: (page: Page) => Page, options?: CommitOptions) => void;
  /** Adds a layer to the active page (on top by default) and selects it. */
  addLayer: (layer: Layer, index?: number) => void;
  removeLayers: (ids: readonly string[]) => void;
  /** Replaces top-level layers by id (canvas move/resize/rotate). */
  replaceLayers: (layers: readonly Layer[]) => void;
  /** Style or property change on layers (e.g. fill, opacity). */
  updateLayers: (ids: readonly string[], update: (layer: Layer) => Layer, label?: string, mergeKey?: string) => void;
  duplicateLayers: (ids: readonly string[]) => void;
  /** Copies layers to the editor clipboard (not part of the design). */
  copyLayers: (ids: readonly string[]) => void;
  cutLayers: (ids: readonly string[]) => void;
  /** Pastes clipboard layers (with new ids, offset each time) and selects them. */
  pasteLayers: () => void;
  /** Moves layers by (dx, dy); repeated nudges merge into one undo step. */
  nudgeLayers: (ids: readonly string[], dx: number, dy: number) => void;
  selectAll: () => void;
  renameProject: (name: string) => void;
  /** Changes the page size (one undo step); layers move by half the change so the design stays centred. */
  resizePage: (width: number, height: number) => void;
  clipboard: Layer[];
  pasteCount: number;
  /** Groups 2+ top-level layers into one group layer. */
  groupLayers: (ids: readonly string[]) => void;
  ungroupLayers: (ids: readonly string[]) => void;
  alignLayers: (ids: readonly string[], mode: AlignMode) => void;
  distributeLayers: (ids: readonly string[], axis: DistributeAxis) => void;
  arrangeLayers: (ids: readonly string[], direction: ArrangeDirection) => void;
  /** Moves one layer to `index` in the stack (0 = bottom). */
  moveLayer: (id: string, index: number) => void;
  renameLayer: (id: string, name: string) => void;
  setLayerVisible: (id: string, visible: boolean) => void;
  setLayerLocked: (id: string, locked: boolean) => void;
  undo: () => void;
  redo: () => void;

  // --- view aids (not part of the design) ---
  showRulers: boolean;
  showGrid: boolean;
  snapping: boolean;
  gridSize: number;
  toggleView: (key: "showRulers" | "showGrid" | "snapping") => void;

  // --- selection (not a design change, not in history) ---
  setSelection: (ids: readonly string[]) => void;

  // --- view ---
  setZoom: (zoom: number) => void;
  /** Zooms keeping `point` (viewport px) fixed on screen. */
  zoomAt: (zoom: number, point: Point) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomToFit: () => void;
  panBy: (dx: number, dy: number) => void;
  setViewport: (size: ViewportSize) => void;
  setEngine: (engine: CanvasEngine | null) => void;

  // --- panels ---
  /**
   * Opens a tab, or collapses the panel when the visible tab is clicked again.
   * `panelVisible` tells whether the panel is currently shown on screen (false on phones in the default state).
   */
  toggleLeftTab: (tab: LeftTab, panelVisible?: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function fitZoom(page: Pick<Page, "width" | "height">, viewport: ViewportSize): number {
  const availableW = viewport.width - FIT_PADDING * 2;
  const availableH = viewport.height - FIT_PADDING * 2;
  if (availableW <= 0 || availableH <= 0) return 1;
  return clampZoom(Math.min(availableW / page.width, availableH / page.height));
}

/** Pan that keeps the page point under `point` fixed while changing zoom. */
export function panForZoomAt(pan: Point, oldZoom: number, newZoom: number, point: Point): Point {
  return {
    x: point.x - ((point.x - pan.x) / oldZoom) * newZoom,
    y: point.y - ((point.y - pan.y) / oldZoom) * newZoom,
  };
}

export function selectActivePage(state: Pick<EditorState, "project" | "activePageId">): Page | null {
  if (!state.project) return null;
  return state.project.pages.find((p) => p.id === state.activePageId) ?? state.project.pages[0] ?? null;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

export const useEditorStore = create<EditorState>()((set, get) => {
  const history = new History<DocumentTarget>();

  const target: DocumentTarget = {
    restore: (snapshot) =>
      set({
        project: snapshot.project,
        activePageId: snapshot.activePageId,
        selectedLayerIds: snapshot.selectedLayerIds,
      }),
  };

  const syncHistoryFlags = () =>
    set({
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      undoLabel: history.undoLabel,
      redoLabel: history.redoLabel,
    });

  return {
    project: null,
    activePageId: null,
    selectedLayerIds: [],

    history,
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,

    zoom: 1,
    pan: { x: 0, y: 0 },
    viewport: { width: 0, height: 0 },

    showRulers: true,
    showGrid: false,
    snapping: true,
    gridSize: 20,
    toggleView: (key) => set((s) => ({ [key]: !s[key] })),

    engine: null,

    leftTab: "edit",
    leftTabSource: "default",
    rightPanelOpen: false,

    loadProject: (input) => {
      const project = parseProject(input);
      const firstPage = project.pages[0];
      history.clear();
      set({ project, activePageId: firstPage?.id ?? null, selectedLayerIds: [] });
      syncHistoryFlags();
      get().zoomToFit();
    },

    commit: (label, change, options = {}) => {
      const state = get();
      const page = selectActivePage(state);
      if (!state.project || !page) return;
      const nextPage = change(page);
      if (nextPage === page) return;

      const existing = new Set(nextPage.layers.map((l) => l.id));
      const selection = (options.select ?? state.selectedLayerIds).filter((id) => existing.has(id));
      const before: DocumentSnapshot = {
        project: state.project,
        activePageId: state.activePageId,
        selectedLayerIds: state.selectedLayerIds,
      };
      const after: DocumentSnapshot = {
        project: {
          ...state.project,
          pages: state.project.pages.map((p) => (p.id === page.id ? nextPage : p)),
          meta: { ...state.project.meta, updatedAt: new Date().toISOString() },
        },
        activePageId: page.id,
        selectedLayerIds: selection,
      };
      history.execute(new SnapshotCommand(label, before, after, options.mergeKey), target);
      syncHistoryFlags();
    },

    addLayer: (layer, index) => {
      // Let the engine fill in measured values (text height, group box) so the panel shows real sizes.
      const measured = get().engine?.normalizeLayer(layer) ?? layer;
      get().commit("Add", (page) => ops.insertLayer(page, measured, index), { select: [measured.id] });
    },

    removeLayers: (ids) => {
      const page = selectActivePage(get());
      // Locked layers are protected from deletion.
      const deletable = ids.filter((id) => !page?.layers.find((l) => l.id === id)?.locked);
      if (deletable.length === 0) return;
      get().commit("Delete", (p) => ops.removeLayers(p, deletable));
    },

    duplicateLayers: (ids) => {
      const page = selectActivePage(get());
      if (!page) return;
      const copies = page.layers
        .filter((l) => ids.includes(l.id))
        .map((l) => ({ afterId: l.id, layer: { ...cloneLayer(l, 20, 20), name: `${l.name} copy`, locked: false } }));
      if (copies.length === 0) return;
      get().commit("Duplicate", (p) => ops.insertCopies(p, copies), { select: copies.map((c) => c.layer.id) });
    },

    clipboard: [],
    pasteCount: 0,

    copyLayers: (ids) => {
      const page = selectActivePage(get());
      const picked = page?.layers.filter((l) => ids.includes(l.id)) ?? [];
      if (picked.length > 0) set({ clipboard: picked, pasteCount: 0 });
    },

    cutLayers: (ids) => {
      get().copyLayers(ids);
      get().removeLayers(ids);
    },

    pasteLayers: () => {
      const { clipboard, pasteCount } = get();
      if (clipboard.length === 0) return;
      const offset = 20 * (pasteCount + 1);
      const copies = clipboard.map((l) => ({ ...cloneLayer(l, offset, offset), locked: false }));
      get().commit(
        "Paste",
        (page) => copies.reduce((p, layer) => ops.insertLayer(p, layer), page),
        { select: copies.map((c) => c.id) },
      );
      set({ pasteCount: pasteCount + 1 });
    },

    nudgeLayers: (ids, dx, dy) => {
      const page = selectActivePage(get());
      const movable = page?.layers.filter((l) => ids.includes(l.id) && !l.locked) ?? [];
      if (movable.length === 0) return;
      get().commit("Move", (p) => ops.replaceLayers(p, movable.map((l) => translateLayer(l, dx, dy))), {
        mergeKey: `nudge:${movable.map((l) => l.id).join(",")}`,
      });
    },

    selectAll: () => {
      const page = selectActivePage(get());
      if (page) get().setSelection(page.layers.filter((l) => l.visible).map((l) => l.id));
    },

    resizePage: (width, height) => {
      const w = Math.round(Math.min(MAX_PAGE_SIZE, Math.max(1, width)));
      const h = Math.round(Math.min(MAX_PAGE_SIZE, Math.max(1, height)));
      get().commit("Resize page", (page) => {
        if (page.width === w && page.height === h) return page;
        const dx = (w - page.width) / 2;
        const dy = (h - page.height) / 2;
        return { ...page, width: w, height: h, layers: page.layers.map((l) => translateLayer(l, dx, dy)) };
      });
      get().zoomToFit();
    },
    renameProject: (name) => {
      const state = get();
      const trimmed = name.trim();
      if (!state.project || !trimmed || trimmed === state.project.name) return;
      const before: DocumentSnapshot = {
        project: state.project,
        activePageId: state.activePageId,
        selectedLayerIds: state.selectedLayerIds,
      };
      const after: DocumentSnapshot = {
        ...before,
        project: { ...state.project, name: trimmed, meta: { ...state.project.meta, updatedAt: new Date().toISOString() } },
      };
      history.execute(new SnapshotCommand("Rename design", before, after), target);
      syncHistoryFlags();
    },

    groupLayers: (ids) => {
      const state = get();
      const page = selectActivePage(state);
      if (!page) return;
      const children = page.layers.filter((l) => ids.includes(l.id));
      const box = unionBounds(children.map(layerBounds));
      if (children.length < 2 || !box) return;
      const count = page.layers.filter((l) => l.type === "group").length + 1;
      const draft: GroupLayer = {
        ...createLayerBase({
          name: `Group ${count}`,
          x: box.left,
          y: box.top,
          width: box.right - box.left,
          height: box.bottom - box.top,
        }),
        type: "group",
        props: { children },
      };
      // The engine measures the exact group box so store and canvas agree.
      const group = state.engine?.normalizeLayer(draft) ?? draft;
      get().commit("Group", (p) => ops.groupLayers(p, children.map((c) => c.id), group), { select: [group.id] });
    },

    ungroupLayers: (ids) => {
      const page = selectActivePage(get());
      const groups = page?.layers.filter((l): l is GroupLayer => l.type === "group" && ids.includes(l.id)) ?? [];
      if (groups.length === 0) return;
      const select = groups.flatMap((g) => g.props.children.map((c) => c.id));
      get().commit("Ungroup", (p) => groups.reduce((acc, g) => ops.ungroupLayer(acc, g.id), p), { select });
    },

    alignLayers: (ids, mode) => {
      const page = selectActivePage(get());
      if (!page) return;
      const layers = page.layers.filter((l) => ids.includes(l.id));
      if (layers.length === 0) return;
      get().commit("Align", (p) => ops.replaceLayers(p, alignLayers(layers, mode, p)));
    },

    distributeLayers: (ids, axis) => {
      const page = selectActivePage(get());
      const layers = page?.layers.filter((l) => ids.includes(l.id)) ?? [];
      if (layers.length < 3) return;
      get().commit("Distribute", (p) => ops.replaceLayers(p, distributeLayers(layers, axis)));
    },

    arrangeLayers: (ids, direction) => {
      if (ids.length === 0) return;
      const label = { forward: "Bring forward", backward: "Send backward", front: "Bring to front", back: "Send to back" }[direction];
      get().commit(label, (p) => ops.arrangeLayers(p, ids, direction));
    },

    moveLayer: (id, index) => get().commit("Reorder", (p) => ops.moveLayerTo(p, id, index)),

    renameLayer: (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      get().updateLayers([id], (l) => (l.name === trimmed ? l : { ...l, name: trimmed }), "Rename");
    },
    setLayerVisible: (id, visible) =>
      get().updateLayers([id], (l) => (l.visible === visible ? l : { ...l, visible }), visible ? "Show" : "Hide"),
    setLayerLocked: (id, locked) =>
      get().updateLayers([id], (l) => (l.locked === locked ? l : { ...l, locked }), locked ? "Lock" : "Unlock"),

    replaceLayers: (layers) => {
      if (layers.length === 0) return;
      const page = selectActivePage(get());
      if (!page) return;
      get().commit(transformLabel(page.layers, layers), (p) => ops.replaceLayers(p, layers));
    },

    updateLayers: (ids, update, label = "Edit", mergeKey) => {
      if (ids.length === 0) return;
      get().commit(label, (page) => ops.updateLayers(page, ids, update), { mergeKey });
    },

    undo: () => {
      if (history.undo(target)) syncHistoryFlags();
    },
    redo: () => {
      if (history.redo(target)) syncHistoryFlags();
    },

    setSelection: (ids) => {
      const page = selectActivePage(get());
      const existing = new Set(page?.layers.map((l) => l.id) ?? []);
      const next = ids.filter((id) => existing.has(id));
      if (!sameIds(next, get().selectedLayerIds)) set({ selectedLayerIds: next });
    },

    setZoom: (zoom) => {
      const { viewport } = get();
      get().zoomAt(zoom, { x: viewport.width / 2, y: viewport.height / 2 });
    },
    zoomAt: (zoom, point) =>
      set((s) => {
        const next = clampZoom(zoom);
        if (next === s.zoom) return {};
        return { zoom: next, pan: panForZoomAt(s.pan, s.zoom, next, point) };
      }),
    zoomIn: () => get().setZoom(get().zoom * ZOOM_STEP),
    zoomOut: () => get().setZoom(get().zoom / ZOOM_STEP),
    zoomToFit: () => {
      const state = get();
      const page = selectActivePage(state);
      if (!page || state.viewport.width === 0) return;
      const zoom = fitZoom(page, state.viewport);
      set({
        zoom,
        pan: {
          x: (state.viewport.width - page.width * zoom) / 2,
          y: (state.viewport.height - page.height * zoom) / 2,
        },
      });
    },
    panBy: (dx, dy) => {
      if (dx === 0 && dy === 0) return;
      set((s) => ({ pan: { x: s.pan.x + dx, y: s.pan.y + dy } }));
    },
    setViewport: (viewport) => {
      const prev = get().viewport;
      if (prev.width === viewport.width && prev.height === viewport.height) return;
      if (prev.width === 0) {
        set({ viewport });
        get().zoomToFit();
        return;
      }
      // Keep the view centred when the canvas area resizes (e.g. a panel opens).
      set((s) => ({
        viewport,
        pan: {
          x: s.pan.x + (viewport.width - prev.width) / 2,
          y: s.pan.y + (viewport.height - prev.height) / 2,
        },
      }));
    },
    setEngine: (engine) => set({ engine }),

    toggleLeftTab: (tab, panelVisible = true) =>
      set((s) => {
        const visibleTab = s.leftTabSource === "default" && !panelVisible ? null : s.leftTab;
        return { leftTab: visibleTab === tab ? null : tab, leftTabSource: "user" };
      }),
    setRightPanelOpen: (rightPanelOpen) => set({ rightPanelOpen }),
  };
});
