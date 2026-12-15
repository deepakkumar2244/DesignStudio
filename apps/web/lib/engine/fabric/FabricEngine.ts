/**
 * Fabric.js v6 implementation of {@link CanvasEngine}.
 * Import this module only on the client (see `loadCanvasEngine`).
 */
import { ActiveSelection, Canvas, FabricImage, Group, Rect, StaticCanvas, cache, type FabricObject } from "fabric";
import { loadGoogleFont } from "@/lib/fonts/googleFonts";
import type {
  CanvasEngine,
  CanvasEngineEvents,
  CreateCanvasEngine,
  GuideSettings,
  RenderPageOptions,
  Size,
  SvgImportResult,
  ViewTransform,
} from "@/lib/engine/CanvasEngine";
import { nearlyEqual, sameIdSet } from "@/lib/engine/nearlyEqual";
import { computeSnap, type Guide } from "@/lib/engine/snapping";
import type { Bounds } from "@/lib/schema/geometry";
import type { Layer, Page } from "@/lib/schema/project";
import {
  ACCENT,
  bindLayerData,
  comparable,
  createObject,
  getLayerData,
  getLayerId,
  readLayer,
  remeasureText,
  updateObject,
  whenObjectReady,
} from "./layerObjects";
import { svgToLayer } from "./svgImport";

/** Filtered images are rendered up to this size for exports (the preview uses less). */
const EXPORT_IMAGE_MAX_SIZE = 8192;

function collectImages(objects: readonly FabricObject[]): FabricImage[] {
  return objects.flatMap((o) => (o instanceof FabricImage ? [o] : o instanceof Group ? collectImages(o.getObjects()) : []));
}

/** Snap distance in screen pixels. */
const SNAP_DISTANCE_PX = 6;
const GUIDE_COLOR = "#ec4899";

/** Axis-aligned bounds of an object in page coordinates. */
function sceneBounds(obj: FabricObject): Bounds {
  const points = obj.getCoords();
  return {
    left: Math.min(...points.map((p) => p.x)),
    top: Math.min(...points.map((p) => p.y)),
    right: Math.max(...points.map((p) => p.x)),
    bottom: Math.max(...points.map((p) => p.y)),
  };
}

/** Wheel delta → zoom factor exponent. */
const WHEEL_ZOOM_SPEED = 0.002;
const LINE_HEIGHT_PX = 16;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

export class FabricEngine implements CanvasEngine {
  /** Exposed for tests and engine internals only. UI code must use the CanvasEngine interface. */
  readonly canvas: Canvas;

  private readonly element: HTMLCanvasElement;
  private readonly pageClip: Rect;
  private readonly entries = new Map<string, FabricObject>();
  private readonly cleanup: (() => void)[] = [];
  private page: Page | null = null;
  private view: ViewTransform = { zoom: 1, pan: { x: 0, y: 0 } };
  /** > 0 while the engine changes the canvas itself; selection events are not reported then. */
  private silent = 0;
  private spaceDown = false;
  private handTool = false;
  private pointerInside = false;
  private panPointer: { id: number; x: number; y: number } | null = null;
  private disposed = false;
  private guideSettings: GuideSettings = { grid: false, gridSize: 20, snapping: true };
  /** Smart guides shown while dragging. */
  private guides: Guide[] = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly events: CanvasEngineEvents,
  ) {
    this.element = document.createElement("canvas");
    container.appendChild(this.element);
    const rect = container.getBoundingClientRect();

    this.canvas = new Canvas(this.element, {
      width: Math.max(1, Math.floor(rect.width)),
      height: Math.max(1, Math.floor(rect.height)),
      preserveObjectStacking: true,
      controlsAboveOverlay: true,
      stopContextMenu: true,
      selectionColor: "rgba(139, 92, 246, 0.08)",
      selectionBorderColor: ACCENT,
      selectionLineWidth: 1,
      backgroundColor: "#ffffff",
    });

    // The background colour fills the canvas; the clip path cuts it (and the layers) to the page.
    this.pageClip = new Rect({ left: 0, top: 0, width: 1, height: 1, strokeWidth: 0, absolutePositioned: true });
    this.canvas.clipPath = this.pageClip;

    this.attachCanvasEvents();
    this.attachDomEvents();
  }

  // -------------------------------------------------------------------------
  // View
  // -------------------------------------------------------------------------

  setViewportSize({ width, height }: Size): void {
    if (width <= 0 || height <= 0) return;
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.setDimensions({ width: Math.floor(width), height: Math.floor(height) });
    this.canvas.requestRenderAll();
  }

  setGuides(settings: GuideSettings): void {
    this.guideSettings = { ...settings };
    this.canvas.requestRenderAll();
  }

  setHandTool(on: boolean): void {
    if (this.handTool === on) return;
    this.handTool = on;
    this.endPan();
    this.setPanMode(on || this.spaceDown);
    this.canvas.requestRenderAll();
  }

  normalizeLayer<T extends Layer>(layer: T): T {
    return readLayer(createObject(layer)) as T;
  }

  setViewTransform(transform: ViewTransform): void {
    const { zoom, pan } = transform;
    if (zoom === this.view.zoom && pan.x === this.view.pan.x && pan.y === this.view.pan.y) return;
    this.view = { zoom, pan: { ...pan } };
    this.canvas.setViewportTransform([zoom, 0, 0, zoom, pan.x, pan.y]);
    this.canvas.requestRenderAll();
  }

  // -------------------------------------------------------------------------
  // Pages and layers
  // -------------------------------------------------------------------------

  loadPage(page: Page): void {
    this.withSilence(() => {
      this.canvas.discardActiveObject();
      this.canvas.remove(...this.canvas.getObjects());
      this.entries.clear();
      this.page = null;
    });
    this.syncPage(page);
  }

  syncPage(page: Page): void {
    this.withSilence(() => {
      this.applyPageFrame(page);

      const wanted = new Set(page.layers.map((l) => l.id));
      const removed = [...this.entries.entries()].filter(([id]) => !wanted.has(id));
      const changed: { layer: Layer; obj: FabricObject }[] = [];
      const created: Layer[] = [];

      for (const layer of page.layers) {
        const obj = this.entries.get(layer.id);
        if (!obj) created.push(layer);
        else if (getLayerData(obj) === layer) continue;
        else if (nearlyEqual(comparable(readLayer(obj)), comparable(layer))) bindLayerData(obj, layer);
        else changed.push({ layer, obj });
      }

      // Objects inside a multi-selection have group-relative coordinates; release them first.
      const touched = new Set<FabricObject>([...removed.map(([, o]) => o), ...changed.map((c) => c.obj)]);
      if (this.canvas.getActiveObjects().some((o) => touched.has(o))) this.canvas.discardActiveObject();

      for (const [id, obj] of removed) {
        this.canvas.remove(obj);
        this.entries.delete(id);
      }
      for (const { layer, obj } of changed) {
        if (!updateObject(obj, layer)) {
          const index = this.canvas.getObjects().indexOf(obj);
          this.canvas.remove(obj);
          const replacement = createObject(layer);
          this.canvas.insertAt(Math.max(0, index), replacement);
          this.entries.set(layer.id, replacement);
        }
      }
      for (const layer of created) {
        const obj = createObject(layer);
        this.canvas.add(obj);
        this.entries.set(layer.id, obj);
      }

      // Match the canvas stacking order to the page (bottom-most first).
      page.layers.forEach((layer, index) => {
        const obj = this.entries.get(layer.id);
        if (obj && this.canvas.getObjects().indexOf(obj) !== index) this.canvas.moveObjectTo(obj, index);
      });

      this.page = page;
    });
    this.canvas.requestRenderAll();
  }

  serializePage(): Page {
    if (!this.page) throw new Error("No page loaded");
    const layers = this.canvas
      .getObjects()
      .filter((obj) => getLayerData(obj) !== undefined)
      .map(readLayer);
    return { ...this.page, layers };
  }

  addLayer(layer: Layer, index?: number): void {
    const page = this.requirePage();
    if (this.entries.has(layer.id)) throw new Error(`Layer ${layer.id} already exists`);
    const at = Math.min(Math.max(index ?? page.layers.length, 0), page.layers.length);
    const obj = createObject(layer);
    this.withSilence(() => this.canvas.insertAt(at, obj));
    this.entries.set(layer.id, obj);
    const layers = [...page.layers];
    layers.splice(at, 0, layer);
    this.page = { ...page, layers };
    this.canvas.requestRenderAll();
  }

  removeLayer(id: string): void {
    const page = this.requirePage();
    const obj = this.entries.get(id);
    if (!obj) return;
    this.withSilence(() => {
      if (this.canvas.getActiveObjects().includes(obj)) this.canvas.discardActiveObject();
      this.canvas.remove(obj);
    });
    this.entries.delete(id);
    this.page = { ...page, layers: page.layers.filter((l) => l.id !== id) };
    this.canvas.requestRenderAll();
  }

  getLayerIds(): string[] {
    return this.canvas.getObjects().map(getLayerId).filter(isDefined);
  }

  /** Test/debug helper: the Fabric object drawn for a layer. */
  objectFor(id: string): FabricObject | undefined {
    return this.entries.get(id);
  }

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------

  select(ids: readonly string[]): void {
    const objects = ids.map((id) => this.entries.get(id)).filter(isDefined);
    const targetIds = objects.map(getLayerId).filter(isDefined);
    if (sameIdSet(this.getSelection(), targetIds)) return;
    this.withSilence(() => {
      this.canvas.discardActiveObject();
      const [first] = objects;
      if (objects.length === 1 && first) this.canvas.setActiveObject(first);
      else if (objects.length > 1) this.canvas.setActiveObject(new ActiveSelection(objects, { canvas: this.canvas }));
    });
    this.canvas.requestRenderAll();
  }

  getSelection(): string[] {
    return this.canvas.getActiveObjects().map(getLayerId).filter(isDefined);
  }

  // -------------------------------------------------------------------------
  // SVG
  // -------------------------------------------------------------------------

  importSVG(svg: string, target: Size): Promise<SvgImportResult> {
    return svgToLayer(svg, target);
  }

  exportSVG(): string {
    const page = this.requirePage();
    const selection = this.getSelection();
    this.withSilence(() => this.canvas.discardActiveObject());
    try {
      return this.canvas.toSVG({
        viewBox: { x: 0, y: 0, width: page.width, height: page.height },
        width: String(page.width),
        height: String(page.height),
      });
    } finally {
      this.select(selection);
    }
  }

  async renderPage(page: Page, options: RenderPageOptions): Promise<HTMLCanvasElement> {
    const scene = await this.buildStaticPage(page, options.transparent, options.matte);
    try {
      return scene.toCanvasElement(options.multiplier);
    } finally {
      void scene.dispose();
    }
  }

  async pageToSVG(page: Page, options: { transparent: boolean; scale: number }): Promise<string> {
    const scene = await this.buildStaticPage(page, options.transparent);
    try {
      // Embed images as data URLs so the SVG works outside the app (blob: URLs do not).
      for (const image of collectImages(scene.getObjects())) {
        const el = image.getElement();
        if (!(el instanceof HTMLImageElement)) continue;
        const canvas = document.createElement("canvas");
        canvas.width = el.naturalWidth;
        canvas.height = el.naturalHeight;
        canvas.getContext("2d")?.drawImage(el, 0, 0);
        const { cropX, cropY, width, height } = image;
        image.setElement(canvas, { width, height });
        image.set({ cropX, cropY, width, height });
      }
      return scene.toSVG({
        viewBox: { x: 0, y: 0, width: page.width, height: page.height },
        width: String(Math.round(page.width * options.scale)),
        height: String(Math.round(page.height * options.scale)),
      });
    } finally {
      void scene.dispose();
    }
  }

  /** Builds a page on an off-screen canvas and waits until everything has loaded. */
  private async buildStaticPage(page: Page, transparent: boolean, matte?: string): Promise<StaticCanvas> {
    const families = new Set<string>();
    const collect = (layers: readonly Layer[]) => {
      for (const l of layers) {
        if (l.type === "text") families.add(l.props.fontFamily);
        if (l.type === "group") collect(l.props.children);
      }
    };
    collect(page.layers);
    await Promise.all([...families].map((f) => loadGoogleFont(f)));

    const background = page.background.type === "color" ? page.background.value : "#ffffff";
    const scene = new StaticCanvas(document.createElement("canvas"), {
      width: page.width,
      height: page.height,
      enableRetinaScaling: false,
      renderOnAddRemove: false,
      backgroundColor: transparent ? (matte ?? "") : background === "transparent" ? (matte ?? "") : background,
    });
    const objects = page.layers.map((layer) => createObject(layer, { imageMaxSize: EXPORT_IMAGE_MAX_SIZE }));
    scene.add(...objects);
    await Promise.all(objects.map(whenObjectReady));
    cache.clearFontCache();
    objects.forEach(remeasureText);
    scene.renderAll();
    return scene;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.cleanup.splice(0)) off();
    this.entries.clear();
    const wrapper = this.canvas.wrapperEl;
    void this.canvas.dispose().then(() => {
      wrapper.remove();
      this.element.remove();
    });
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private requirePage(): Page {
    if (!this.page) throw new Error("No page loaded");
    return this.page;
  }

  private withSilence<T>(fn: () => T): T {
    this.silent += 1;
    try {
      return fn();
    } finally {
      this.silent -= 1;
    }
  }

  private applyPageFrame(page: Page): void {
    this.canvas.backgroundColor = page.background.type === "color" ? page.background.value : "#ffffff";
    if (this.pageClip.width !== page.width || this.pageClip.height !== page.height) {
      this.pageClip.set({ width: page.width, height: page.height });
    }
  }

  private attachCanvasEvents(): void {
    const reportSelection = () => {
      if (this.silent === 0) this.events.selectionChanged(this.getSelection());
    };
    this.cleanup.push(
      this.canvas.on("selection:created", reportSelection),
      this.canvas.on("selection:updated", reportSelection),
      this.canvas.on("selection:cleared", reportSelection),
      this.canvas.on("object:modified", ({ target }) => this.handleModified(target)),
      // Text typed directly on the canvas (double-click a text box).
      this.canvas.on("text:editing:exited", ({ target }) => this.handleModified(target)),
      this.canvas.on("object:moving", ({ target }) => this.snap(target)),
      this.canvas.on("mouse:up", () => this.clearGuides()),
      this.canvas.on("after:render", ({ ctx }) => this.drawOverlays(ctx)),
    );

    // Web fonts load asynchronously: re-measure text once they are ready.
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (fonts) {
      const onFontsLoaded = () => {
        cache.clearFontCache();
        let changed = false;
        for (const obj of this.canvas.getObjects()) changed = remeasureText(obj) || changed;
        if (changed) this.canvas.requestRenderAll();
      };
      fonts.addEventListener("loadingdone", onFontsLoaded);
      this.cleanup.push(() => fonts.removeEventListener("loadingdone", onFontsLoaded));
    }
  }

  /** Snaps the dragged object to the page and other layers, and records guides to draw. */
  snap(target: FabricObject): void {
    const page = this.page;
    if (!this.guideSettings.snapping || !page) {
      this.guides = [];
      return;
    }
    target.setCoords();
    const moving = sceneBounds(target);
    const exclude = new Set<FabricObject>(target instanceof ActiveSelection ? target.getObjects() : [target]);
    const targets: Bounds[] = [{ left: 0, top: 0, right: page.width, bottom: page.height }];
    for (const obj of this.canvas.getObjects()) {
      if (!exclude.has(obj) && obj.visible) targets.push(sceneBounds(obj));
    }
    const { dx, dy, guides } = computeSnap(moving, targets, SNAP_DISTANCE_PX / this.view.zoom);
    if (dx !== 0 || dy !== 0) {
      target.set({ left: target.left + dx, top: target.top + dy });
      target.setCoords();
    }
    this.guides = guides;
  }

  /** Guides currently shown (for tests). */
  getGuides(): readonly Guide[] {
    return this.guides;
  }

  private clearGuides(): void {
    if (this.guides.length === 0) return;
    this.guides = [];
    this.canvas.requestRenderAll();
  }

  /** Grid and smart guides, drawn on top of the scene in page coordinates. */
  private drawOverlays(ctx: CanvasRenderingContext2D): void {
    const page = this.page;
    if (!page) return;
    const { grid, gridSize } = this.guideSettings;
    const showGrid = grid && gridSize * this.view.zoom >= 6;
    if (!showGrid && this.guides.length === 0) return;

    const { zoom, pan } = this.view;
    ctx.save();
    ctx.transform(zoom, 0, 0, zoom, pan.x, pan.y);
    ctx.lineWidth = 1 / zoom;
    if (showGrid) {
      ctx.beginPath();
      for (let x = gridSize; x < page.width; x += gridSize) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, page.height);
      }
      for (let y = gridSize; y < page.height; y += gridSize) {
        ctx.moveTo(0, y);
        ctx.lineTo(page.width, y);
      }
      ctx.strokeStyle = "rgba(100, 116, 139, 0.28)";
      ctx.stroke();
    }
    if (this.guides.length > 0) {
      ctx.beginPath();
      for (const g of this.guides) {
        if (g.orientation === "vertical") {
          ctx.moveTo(g.position, g.from);
          ctx.lineTo(g.position, g.to);
        } else {
          ctx.moveTo(g.from, g.position);
          ctx.lineTo(g.to, g.position);
        }
      }
      ctx.strokeStyle = GUIDE_COLOR;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Move / resize / rotate finished on the canvas: report the new layers to the store. */
  private handleModified(target: FabricObject | undefined): void {
    if (!target) return;
    const objects = target instanceof ActiveSelection ? target.getObjects() : [target];
    const layers: Layer[] = [];
    for (const obj of objects) {
      const before = getLayerData(obj);
      if (!before) continue;
      const layer = readLayer(obj);
      // Nothing changed (e.g. text editing left the text as it was): no undo step.
      if (nearlyEqual(comparable(layer), comparable(before))) continue;
      // Outside a selection, bake the scale into width/height; otherwise just remember the data.
      if (obj.group || !updateObject(obj, layer)) bindLayerData(obj, layer);
      layers.push(layer);
    }
    if (layers.length > 0) this.events.layersChanged(layers);
  }

  private listen<E extends Event>(
    target: EventTarget,
    type: string,
    handler: (event: E) => void,
    options?: AddEventListenerOptions,
  ): void {
    const listener = handler as EventListener;
    target.addEventListener(type, listener, options);
    this.cleanup.push(() => target.removeEventListener(type, listener, options));
  }

  private attachDomEvents(): void {
    const { container } = this;
    this.listen<WheelEvent>(container, "wheel", this.onWheel, { passive: false });
    // Capture phase: runs before Fabric's own listeners, so panning never selects or moves objects.
    this.listen<PointerEvent>(container, "pointerdown", this.onPointerDown, { capture: true });
    this.listen<MouseEvent>(container, "mousedown", this.onMouseDown, { capture: true });
    this.listen<PointerEvent>(container, "pointermove", this.onPointerMove, { capture: true });
    this.listen<PointerEvent>(container, "pointerup", this.onPointerUp, { capture: true });
    this.listen<PointerEvent>(container, "pointercancel", this.onPointerUp, { capture: true });
    this.listen<PointerEvent>(container, "pointerenter", () => (this.pointerInside = true));
    this.listen<PointerEvent>(container, "pointerleave", () => (this.pointerInside = false));
    this.listen<KeyboardEvent>(window, "keydown", this.onKeyDown);
    this.listen<KeyboardEvent>(window, "keyup", this.onKeyUp);
    this.listen<FocusEvent>(window, "blur", this.onBlur);
  }

  private localPoint(e: MouseEvent): { x: number; y: number } {
    const rect = this.container.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? LINE_HEIGHT_PX : e.deltaMode === 2 ? this.container.clientHeight : 1;
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * unit * WHEEL_ZOOM_SPEED);
      this.events.zoomRequested(this.view.zoom * factor, this.localPoint(e));
      return;
    }
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (e.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    this.events.panRequested(-dx, -dy);
  };

  private wantsPan(e: MouseEvent): boolean {
    return this.spaceDown || this.handTool || e.button === 1;
  }

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.wantsPan(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.wantsPan(e)) return;
    e.preventDefault();
    e.stopPropagation();
    this.panPointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      this.container.setPointerCapture?.(e.pointerId);
    } catch {
      // Pointer capture is optional.
    }
    this.canvas.setCursor("grabbing");
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const pointer = this.panPointer;
    if (!pointer) return;
    e.stopPropagation();
    const dx = e.clientX - pointer.x;
    const dy = e.clientY - pointer.y;
    this.panPointer = { ...pointer, x: e.clientX, y: e.clientY };
    this.events.panRequested(dx, dy);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (!this.panPointer) return;
    e.stopPropagation();
    this.endPan();
  };

  private endPan(): void {
    if (this.panPointer) {
      try {
        this.container.releasePointerCapture?.(this.panPointer.id);
      } catch {
        // Already released.
      }
    }
    this.panPointer = null;
    this.canvas.setCursor(this.spaceDown || this.handTool ? "grab" : "default");
  }

  private setPanMode(on: boolean): void {
    this.canvas.skipTargetFind = on;
    this.canvas.selection = !on;
    this.canvas.defaultCursor = on ? "grab" : "default";
    this.canvas.hoverCursor = on ? "grab" : "move";
    this.canvas.setCursor(this.canvas.defaultCursor);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.code !== "Space" || isEditableTarget(e.target)) return;
    const focus = document.activeElement;
    const neutralFocus = !focus || focus === document.body || this.container.contains(focus);
    if (!this.pointerInside && !neutralFocus) return;
    e.preventDefault();
    if (!this.spaceDown) {
      this.spaceDown = true;
      this.setPanMode(true);
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (e.code !== "Space" || !this.spaceDown) return;
    e.preventDefault();
    this.spaceDown = false;
    this.endPan();
    this.setPanMode(this.handTool);
  };

  private readonly onBlur = (): void => {
    if (!this.spaceDown && !this.panPointer) return;
    this.spaceDown = false;
    this.endPan();
    this.setPanMode(this.handTool);
  };
}

export const createFabricEngine: CreateCanvasEngine = (container, events) => new FabricEngine(container, events);
