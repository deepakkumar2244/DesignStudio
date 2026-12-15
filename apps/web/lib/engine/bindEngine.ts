/**
 * Glue between the editor store (master copy) and a CanvasEngine.
 * Store → engine: page content, selection, viewport size and view transform.
 * Engine → store: canvas edits, selection, zoom and pan requests.
 */
import type { StoreApi } from "zustand";
import type { EditorState } from "@/store/editorStore";
import { selectActivePage } from "@/store/editorStore";
import type { CanvasEngine, CanvasEngineEvents } from "./CanvasEngine";
import { sameIdSet } from "./nearlyEqual";
import type { Page } from "@/lib/schema/project";

type EditorStore = Pick<StoreApi<EditorState>, "getState" | "subscribe">;

export function createEngineEvents(store: EditorStore): CanvasEngineEvents {
  return {
    layersChanged: (layers) => store.getState().replaceLayers(layers),
    selectionChanged: (ids) => store.getState().setSelection(ids),
    zoomRequested: (zoom, point) => store.getState().zoomAt(zoom, point),
    panRequested: (dx, dy) => store.getState().panBy(dx, dy),
  };
}

/** Pushes store state into the engine now and on every change. Returns an unsubscribe function. */
export function bindEngineToStore(engine: CanvasEngine, store: EditorStore): () => void {
  let renderedPage: Page | null = null;

  const apply = (state: EditorState, prev: EditorState | null) => {
    if (!prev || state.viewport !== prev.viewport) engine.setViewportSize(state.viewport);
    if (!prev || state.zoom !== prev.zoom || state.pan !== prev.pan) {
      engine.setViewTransform({ zoom: state.zoom, pan: state.pan });
    }
    if (!prev || state.showGrid !== prev.showGrid || state.gridSize !== prev.gridSize || state.snapping !== prev.snapping) {
      engine.setGuides({ grid: state.showGrid, gridSize: state.gridSize, snapping: state.snapping });
    }

    const page = selectActivePage(state);
    let pageChanged = false;
    if (page && page !== renderedPage) {
      if (!renderedPage || renderedPage.id !== page.id) engine.loadPage(page);
      else engine.syncPage(page);
      renderedPage = page;
      pageChanged = true;
    }

    if (page && (pageChanged || !prev || state.selectedLayerIds !== prev.selectedLayerIds)) {
      if (!sameIdSet(engine.getSelection(), state.selectedLayerIds)) engine.select(state.selectedLayerIds);
    }
  };

  apply(store.getState(), null);
  return store.subscribe((state, prev) => apply(state, prev));
}
