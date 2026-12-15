/**
 * Engine-agnostic canvas interface. UI and store code depend only on this file,
 * never on Fabric.js, so the renderer can be swapped (e.g. for PixiJS/WebGL) later.
 *
 * Data flow: the project JSON in the editor store is the master copy.
 * The store pushes pages, selection and the view transform into the engine;
 * the engine reports user interaction back through {@link CanvasEngineEvents}.
 */
import type { Layer, Page } from "@/lib/schema/project";

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Page point p is drawn at p * zoom + pan (in viewport pixels). */
export interface ViewTransform {
  zoom: number;
  pan: Point;
}

export interface CanvasEngineEvents {
  /** The user moved, resized or rotated layers on the canvas. Full updated top-level layers. */
  layersChanged: (layers: Layer[]) => void;
  /** The user changed the selection on the canvas. Top-level layer ids. */
  selectionChanged: (ids: string[]) => void;
  /** Ctrl+scroll / pinch: zoom to `zoom`, keeping viewport point `point` fixed. */
  zoomRequested: (zoom: number, point: Point) => void;
  /** Space+drag or scroll: move the view by (dx, dy) viewport pixels. */
  panRequested: (dx: number, dy: number) => void;
}

export interface SvgImportResult {
  /** A vector-path layer, or a group of them when the SVG has several shapes. */
  layer: Layer;
  /** SVG elements that could not be converted (text, embedded images). */
  skipped: number;
}

export interface GuideSettings {
  /** Draw a grid over the page. */
  grid: boolean;
  /** Grid spacing in page units. */
  gridSize: number;
  /** Snap moving layers to the page and other layers, with smart guides. */
  snapping: boolean;
}

export interface RenderPageOptions {
  multiplier: number;
  /** Leave the page background out (PNG/WebP/SVG). */
  transparent: boolean;
  /** Paint this colour behind everything (e.g. white for JPG when the page background is transparent). */
  matte?: string;
}

export interface CanvasEngine {
  /** Size of the drawing surface in viewport pixels. */
  setViewportSize(size: Size): void;
  setViewTransform(transform: ViewTransform): void;
  setGuides(settings: GuideSettings): void;
  /** Hand tool: dragging anywhere moves the view instead of selecting (like holding Space). */
  setHandTool(on: boolean): void;

  /**
   * The layer exactly as the engine would read it back after drawing it
   * (fills in measured values such as text height and group bounds).
   */
  normalizeLayer<T extends Layer>(layer: T): T;

  /** Clears the canvas and renders `page`. */
  loadPage(page: Page): void;
  /** Brings the canvas in line with `page` (adds, removes, updates and reorders only what changed). */
  syncPage(page: Page): void;
  /** Reads the current canvas state back into the project schema. */
  serializePage(): Page;

  addLayer(layer: Layer, index?: number): void;
  removeLayer(id: string): void;
  /** Ids of the layers currently on the canvas, bottom-most first. */
  getLayerIds(): string[];

  /** Programmatic selection; does not emit `selectionChanged`. */
  select(ids: readonly string[]): void;
  getSelection(): string[];

  /**
   * Renders any page off-screen at `multiplier` × its size, after its images (with filters,
   * at export quality) and fonts have loaded. The visible canvas is not touched.
   */
  renderPage(page: Page, options: RenderPageOptions): Promise<HTMLCanvasElement>;
  /** Any page as a standalone SVG document (images embedded as data URLs). */
  pageToSVG(page: Page, options: { transparent: boolean; scale: number }): Promise<string>;

  /** Parses an SVG document into project layers, scaled and centred to fit `target`. */
  importSVG(svg: string, target: Size): Promise<SvgImportResult>;
  /** The current page as an SVG document. */
  exportSVG(): string;

  dispose(): void;
}

export type CreateCanvasEngine = (container: HTMLElement, events: CanvasEngineEvents) => CanvasEngine;

/** Loads the engine implementation on demand (client only; keeps Fabric out of the server bundle). */
export async function loadCanvasEngine(container: HTMLElement, events: CanvasEngineEvents): Promise<CanvasEngine> {
  const { createFabricEngine } = await import("./fabric/FabricEngine");
  return createFabricEngine(container, events);
}
