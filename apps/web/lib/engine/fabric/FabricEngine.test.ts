import { ActiveSelection } from "fabric";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindEngineToStore, createEngineEvents } from "@/lib/engine/bindEngine";
import { createLayerBase, createShapeLayer } from "@/lib/schema/factories";
import { createProject, pageSchema, type GroupLayer, type Layer, type Page } from "@/lib/schema/project";
import { MAX_ZOOM, MIN_ZOOM, selectActivePage, useEditorStore } from "@/store/editorStore";
import { FabricEngine } from "./FabricEngine";

const initialState = useEditorStore.getState();

function makeContainer(): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  return el;
}

function blankPage(layers: Layer[] = []): Page {
  const page = createProject().pages[0];
  if (!page) throw new Error("no page");
  return { ...page, layers };
}

function rect(id: string, x: number, y: number, w: number, h: number, extra: Partial<Layer> = {}) {
  return createShapeLayer({ id, name: id, x, y, width: w, height: h, ...extra } as Parameters<typeof createShapeLayer>[0]);
}

/** Engine wired to the real store, the way CanvasArea does it. */
function setupBound() {
  const engine = new FabricEngine(makeContainer(), createEngineEvents(useEditorStore));
  useEditorStore.getState().loadProject(createProject());
  useEditorStore.getState().setViewport({ width: 1000, height: 800 });
  const unbind = bindEngineToStore(engine, useEditorStore);
  return { engine, unbind };
}

let engines: FabricEngine[] = [];

beforeEach(() => {
  useEditorStore.setState(initialState, true);
  engines = [];
});

afterEach(() => {
  engines.forEach((e) => e.dispose());
  document.body.replaceChildren();
});

function track<T extends { engine: FabricEngine }>(value: T): T {
  engines.push(value.engine);
  return value;
}

describe("FabricEngine: project → engine → serialize", () => {
  it("round-trips a page with every layer type unchanged", () => {
    const group: GroupLayer = {
      ...createLayerBase({ id: "group", name: "Group", x: 500, y: 500, width: 200, height: 200 }),
      type: "group",
      props: { children: [rect("g-a", 500, 500, 100, 100), rect("g-b", 650, 550, 50, 150, { opacity: 0.5 })] },
    };
    const page = blankPage([
      createShapeLayer({
        id: "rect",
        x: 100,
        y: 120,
        width: 300,
        height: 200,
        props: { kind: "rect", fill: "#ef4444", stroke: { color: "#111827", width: 4 }, radius: 12 },
      }),
      createShapeLayer({ id: "circle", x: 40, y: 600, width: 180, height: 120, rotation: 45, props: { kind: "circle" } }),
      createShapeLayer({
        id: "triangle",
        x: 700,
        y: 80,
        width: 160,
        height: 140,
        opacity: 0.5,
        blendMode: "multiply",
        locked: true,
        props: { kind: "triangle" },
      }),
      createShapeLayer({ id: "star", x: 10, y: 10, width: 50, height: 50, props: { kind: "star" } }),
      {
        ...createLayerBase({ id: "text", x: 200, y: 900, width: 400, height: 60, rotation: 10 }),
        type: "text",
        props: {
          content: "Hello",
          fontFamily: "Inter",
          fontSize: 48,
          fontWeight: 700,
          fontStyle: "normal",
          underline: false,
          fill: "#111827",
          textAlign: "left",
          letterSpacing: 0,
          lineHeight: 1.2,
          stroke: null,
          shadow: null,
          curve: 0,
        },
      },
      {
        ...createLayerBase({ id: "image", x: 600, y: 700, width: 320, height: 240, visible: false }),
        type: "image",
        props: {
          assetId: "asset-1",
          src: "blob:http://localhost/abc",
          naturalWidth: 4000,
          naturalHeight: 3000,
          crop: null,
          flipX: false,
          flipY: false,
        },
        adjustments: [{ op: "brightness", value: 0.2 }],
      },
      {
        ...createLayerBase({ id: "path", x: 300, y: 300, width: 200, height: 160, rotation: 30 }),
        type: "vector-path",
        props: { d: "M 0 0 L 100 0 L 50 80 Z", fill: "#22c55e", stroke: null },
      },
      group,
    ]);

    const engine = new FabricEngine(makeContainer(), createEngineEvents(useEditorStore));
    engines.push(engine);
    engine.loadPage(page);

    const serialized = engine.serializePage();
    // Text height is measured by the canvas from content, font and width; everything else is unchanged.
    const measured = serialized.layers.find((l) => l.id === "text")?.height ?? 0;
    expect(measured).toBeGreaterThan(0);
    const expected = { ...page, layers: page.layers.map((l) => (l.id === "text" ? { ...l, height: measured } : l)) };
    expect(serialized).toEqual(expected);
    expect(pageSchema.safeParse(serialized).success).toBe(true);
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(JSON.parse(JSON.stringify(expected)));
  });

  it("round-trips a group the user rotated", () => {
    const { engine } = track(setupBound());
    const group: GroupLayer = {
      ...createLayerBase({ id: "group", x: 100, y: 100, width: 300, height: 100 }),
      type: "group",
      props: { children: [rect("a", 100, 100, 100, 100), rect("b", 300, 100, 100, 100)] },
    };
    useEditorStore.getState().addLayer(group);

    const obj = engine.objectFor("group");
    if (!obj) throw new Error("group not rendered");
    obj.rotate(30);
    obj.setCoords();
    engine.canvas.fire("object:modified", { target: obj });

    const stored = selectActivePage(useEditorStore.getState());
    if (!stored) throw new Error("no page");
    expect(stored.layers[0]?.rotation).toBe(30);

    // A fresh engine rebuilds exactly the same group from the stored JSON.
    const fresh = new FabricEngine(makeContainer(), createEngineEvents(useEditorStore));
    engines.push(fresh);
    fresh.loadPage(stored);
    const again = fresh.serializePage();
    expect(again.layers[0]?.rotation).toBeCloseTo(30, 5);
    expect(JSON.stringify(again)).toEqual(JSON.stringify(stored));
  });
});

describe("FabricEngine + store", () => {
  it("adding a layer in the store draws it and selects it", () => {
    const { engine } = track(setupBound());
    useEditorStore.getState().addLayer(rect("r1", 10, 10, 100, 100));

    expect(engine.getLayerIds()).toEqual(["r1"]);
    expect(engine.getSelection()).toEqual(["r1"]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(["r1"]);
  });

  it("selecting on the canvas updates selectedLayerIds", () => {
    const { engine } = track(setupBound());
    const { addLayer } = useEditorStore.getState();
    addLayer(rect("a", 10, 10, 100, 100));
    addLayer(rect("b", 200, 10, 100, 100));

    engine.canvas.discardActiveObject();
    expect(useEditorStore.getState().selectedLayerIds).toEqual([]);

    const a = engine.objectFor("a");
    const b = engine.objectFor("b");
    if (!a || !b) throw new Error("missing objects");
    engine.canvas.setActiveObject(a);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(["a"]);

    engine.canvas.setActiveObject(new ActiveSelection([a, b], { canvas: engine.canvas }));
    expect(useEditorStore.getState().selectedLayerIds).toEqual(["a", "b"]);
  });

  it("selecting in the store selects on the canvas", () => {
    const { engine } = track(setupBound());
    const { addLayer } = useEditorStore.getState();
    addLayer(rect("a", 10, 10, 100, 100));
    addLayer(rect("b", 200, 10, 100, 100));

    useEditorStore.getState().setSelection(["a", "b"]);
    expect(engine.getSelection().sort()).toEqual(["a", "b"]);
    useEditorStore.getState().setSelection([]);
    expect(engine.getSelection()).toEqual([]);
  });

  it("removing a layer in the store removes it from the canvas and the selection", () => {
    const { engine } = track(setupBound());
    const { addLayer } = useEditorStore.getState();
    addLayer(rect("a", 10, 10, 100, 100));
    addLayer(rect("b", 200, 10, 100, 100));

    useEditorStore.getState().removeLayers(["b"]);
    expect(engine.getLayerIds()).toEqual(["a"]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([]);
    expect(engine.getSelection()).toEqual([]);
  });

  it("moving, resizing and rotating on the canvas writes back to the store", () => {
    const { engine } = track(setupBound());
    useEditorStore.getState().addLayer(rect("a", 10, 10, 100, 50));
    const obj = engine.objectFor("a");
    if (!obj) throw new Error("missing object");

    obj.set({ left: 321, top: 123, scaleX: 2, angle: 15 });
    obj.setCoords();
    engine.canvas.fire("object:modified", { target: obj });

    const layer = selectActivePage(useEditorStore.getState())?.layers[0];
    expect(layer).toMatchObject({ x: 321, y: 123, width: 200, height: 50, rotation: 15 });
    // Scale is baked into width so the stored JSON never carries a scale factor.
    expect(engine.objectFor("a")).toMatchObject({ width: 200, scaleX: 1 });
  });

  it("moving a multi-selection writes page coordinates for every layer", () => {
    const { engine } = track(setupBound());
    const { addLayer, setSelection } = useEditorStore.getState();
    addLayer(rect("a", 10, 10, 100, 100));
    addLayer(rect("b", 200, 50, 100, 100));
    setSelection(["a", "b"]);

    const selection = engine.canvas.getActiveObject();
    if (!(selection instanceof ActiveSelection)) throw new Error("expected multi-selection");
    selection.set({ left: selection.left + 40, top: selection.top + 5 });
    selection.setCoords();
    engine.canvas.fire("object:modified", { target: selection });

    const layers = selectActivePage(useEditorStore.getState())?.layers ?? [];
    expect(layers.map((l) => [l.id, l.x, l.y])).toEqual([
      ["a", 50, 15],
      ["b", 240, 55],
    ]);
    // Store and canvas still agree once the selection is released.
    useEditorStore.getState().setSelection([]);
    expect(engine.serializePage().layers).toEqual(layers);
  });

  it("keeps the canvas stacking order equal to the layer order", () => {
    const { engine } = track(setupBound());
    const { addLayer } = useEditorStore.getState();
    addLayer(rect("a", 0, 0, 10, 10));
    addLayer(rect("b", 0, 0, 10, 10));
    addLayer(rect("c", 0, 0, 10, 10), 0);
    expect(engine.getLayerIds()).toEqual(["c", "a", "b"]);
  });

  it("engine add/remove/select methods work without the store", () => {
    const engine = new FabricEngine(makeContainer(), createEngineEvents(useEditorStore));
    engines.push(engine);
    engine.loadPage(blankPage());
    engine.addLayer(rect("a", 0, 0, 10, 10));
    engine.addLayer(rect("b", 0, 0, 10, 10), 0);
    expect(engine.getLayerIds()).toEqual(["b", "a"]);
    engine.select(["a"]);
    expect(engine.getSelection()).toEqual(["a"]);
    engine.removeLayer("a");
    expect(engine.getLayerIds()).toEqual(["b"]);
    expect(engine.getSelection()).toEqual([]);
    expect(engine.serializePage().layers.map((l) => l.id)).toEqual(["b"]);
  });
});

describe("FabricEngine view", () => {
  it("Ctrl+scroll zooms around the pointer and stays within 10%–500%", () => {
    const { engine } = track(setupBound());
    const container = engine.canvas.wrapperEl.parentElement;
    if (!container) throw new Error("no container");
    const before = useEditorStore.getState();
    const pagePointUnderMouse = (s: typeof before) => ({
      x: (300 - s.pan.x) / s.zoom,
      y: (200 - s.pan.y) / s.zoom,
    });
    const anchor = pagePointUnderMouse(before);

    container.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, clientX: 300, clientY: 200 }));
    const after = useEditorStore.getState();
    expect(after.zoom).toBeGreaterThan(before.zoom);
    expect(pagePointUnderMouse(after).x).toBeCloseTo(anchor.x, 6);
    expect(pagePointUnderMouse(after).y).toBeCloseTo(anchor.y, 6);
    expect(engine.canvas.viewportTransform[0]).toBeCloseTo(after.zoom);

    for (let i = 0; i < 50; i++) {
      container.dispatchEvent(new WheelEvent("wheel", { deltaY: -500, ctrlKey: true }));
    }
    expect(useEditorStore.getState().zoom).toBe(MAX_ZOOM);
    for (let i = 0; i < 50; i++) {
      container.dispatchEvent(new WheelEvent("wheel", { deltaY: 500, ctrlKey: true }));
    }
    expect(useEditorStore.getState().zoom).toBe(MIN_ZOOM);
  });

  it("plain scroll pans the view", () => {
    const { engine } = track(setupBound());
    const container = engine.canvas.wrapperEl.parentElement;
    if (!container) throw new Error("no container");
    const { pan } = useEditorStore.getState();
    container.dispatchEvent(new WheelEvent("wheel", { deltaX: 10, deltaY: 30 }));
    expect(useEditorStore.getState().pan).toEqual({ x: pan.x - 10, y: pan.y - 30 });
  });

  it("slider zoom in the store is applied to the canvas", () => {
    const { engine } = track(setupBound());
    useEditorStore.getState().setZoom(2);
    const { zoom, pan } = useEditorStore.getState();
    expect(engine.canvas.viewportTransform).toEqual([zoom, 0, 0, zoom, pan.x, pan.y]);
  });
});

describe("SVG import and export", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
    <rect x="2" y="2" width="8" height="8" fill="red"/>
    <circle cx="17" cy="6" r="4" fill="#00ff00"/>
    <path d="M2 14 L22 14 L12 22 Z" fill="blue" stroke="black" stroke-width="1"/>
    <text x="0" y="0">hi</text>
  </svg>`;

  it("imports shapes as vector paths, fitted and centred on the page", async () => {
    const { engine } = track(setupBound());
    const { layer, skipped } = await engine.importSVG(svg, { width: 1080, height: 1080 });

    expect(skipped).toBe(1);
    expect(layer.type).toBe("group");
    if (layer.type !== "group") return;
    expect(layer.props.children.map((c) => c.type)).toEqual(["vector-path", "vector-path", "vector-path"]);
    expect(layer.props.children.map((c) => (c.type === "vector-path" ? c.props.fill : null))).toEqual([
      "#ff0000",
      "#00ff00",
      "#0000ff",
    ]);
    expect(Math.max(layer.width, layer.height)).toBeCloseTo(540, 0);
    expect(layer.x + layer.width / 2).toBeCloseTo(540, 0);
    expect(layer.y + layer.height / 2).toBeCloseTo(540, 0);

    // The imported layer round-trips through the canvas.
    useEditorStore.getState().addLayer(layer);
    const stored = selectActivePage(useEditorStore.getState());
    expect(engine.serializePage()).toEqual(stored);
  });

  it("keeps rounded rectangle corners", async () => {
    const { engine } = track(setupBound());
    const { layer } = await engine.importSVG(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" rx="2" fill="#000"/></svg>`,
      { width: 100, height: 100 },
    );
    expect(layer.type === "vector-path" && layer.props.d.includes("C")).toBe(true);
  });

  it("imports a single shape as one vector-path layer", async () => {
    const { engine } = track(setupBound());
    const { layer } = await engine.importSVG(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0 L10 0 L10 10 Z" fill="#123456"/></svg>`,
      { width: 1000, height: 500 },
    );
    expect(layer.type).toBe("vector-path");
    expect(layer.height).toBeCloseTo(250, 0);
  });

  it("rejects an SVG without shapes", async () => {
    const { engine } = track(setupBound());
    await expect(
      engine.importSVG(`<svg xmlns="http://www.w3.org/2000/svg"><text>only text</text></svg>`, { width: 100, height: 100 }),
    ).rejects.toThrow();
  });

  it("exports the page as SVG in page coordinates", async () => {
    const { engine } = track(setupBound());
    const { layer } = await engine.importSVG(svg, { width: 1080, height: 1080 });
    useEditorStore.getState().addLayer(layer);

    const out = engine.exportSVG();
    expect(out).toContain("<svg");
    expect(out).toContain('viewBox="0 0 1080 1080"');
    expect(out.match(/<path/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    // Export keeps the selection.
    expect(engine.getSelection()).toEqual([layer.id]);
  });
});
