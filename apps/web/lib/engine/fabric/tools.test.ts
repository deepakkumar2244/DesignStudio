import { FabricImage, Path, Textbox, type IText } from "fabric";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindEngineToStore, createEngineEvents } from "@/lib/engine/bindEngine";
import { outlineToPathData, shapeOutline, starPoints } from "@/lib/engine/shapePaths";
import {
  createDefaultShape,
  createImageLayer,
  createPresetText,
  createTextLayer,
} from "@/lib/schema/factories";
import { createProject, layerSchema, type ShapeKind } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { FabricEngine } from "./FabricEngine";

const initial = useEditorStore.getState();
const store = () => useEditorStore.getState();
const layers = () => selectActivePage(store())?.layers ?? [];
const PAGE = { width: 1080, height: 1080 };

let engine: FabricEngine;
let unbind: () => void;

beforeEach(() => {
  useEditorStore.setState(initial, true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  engine = new FabricEngine(container, createEngineEvents(useEditorStore));
  store().loadProject(createProject());
  store().setViewport({ width: 1000, height: 800 });
  unbind = bindEngineToStore(engine, useEditorStore);
});

afterEach(() => {
  unbind();
  engine.dispose();
  document.body.replaceChildren();
});

describe("shape outlines", () => {
  it("stay inside the layer box and export as SVG paths", () => {
    for (const kind of ["line", "arrow", "star"] as const) {
      const outline = shapeOutline(kind, 200, 80);
      for (const p of outline.flatMap((o) => o.points)) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(200);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(80);
      }
      const path = new Path(outlineToPathData(outline), { strokeWidth: 0 });
      expect(path.width).toBeGreaterThan(0);
    }
    expect(outlineToPathData(shapeOutline("line", 100, 10))).toBe("M 0 5 L 100 5");
  });

  it("builds a 5-point star with 10 corners inside the box", () => {
    const pts = starPoints(100, 100);
    expect(pts).toHaveLength(10);
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(100);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(100);
    }
  });
});

describe("shapes tool", () => {
  it("every shape kind renders and round-trips", () => {
    const kinds: ShapeKind[] = ["rect", "circle", "triangle", "line", "arrow", "star"];
    kinds.forEach((kind, i) => store().addLayer(createDefaultShape(kind, PAGE, i + 1)));
    expect(engine.getLayerIds()).toHaveLength(6);
    expect(engine.serializePage()).toEqual(selectActivePage(store()));
    for (const layer of layers()) expect(layerSchema.safeParse(layer).success).toBe(true);
    // SVG export draws the outline shapes as paths.
    expect(engine.exportSVG().match(/<path/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("resizing a star on the canvas keeps its box and style", () => {
    store().addLayer(createDefaultShape("star", PAGE));
    const [star] = layers();
    if (!star) throw new Error("no star");
    const obj = engine.objectFor(star.id);
    if (!obj) throw new Error("no object");
    obj.set({ scaleX: obj.scaleX * 1.5 });
    engine.canvas.fire("object:modified", { target: obj });
    expect(layers()[0]).toMatchObject({ width: star.width * 1.5, height: star.height, props: star.props });
    expect(engine.serializePage()).toEqual(selectActivePage(store()));
  });

  it("style edits from the properties panel update the canvas and are undoable", () => {
    store().addLayer(createDefaultShape("rect", PAGE));
    const id = store().selectedLayerIds[0] ?? "";
    store().updateLayers([id], (l) => (l.type === "shape" ? { ...l, props: { ...l.props, fill: "#ff0000", radius: 20 } } : l), "Fill");
    expect(engine.objectFor(id)).toMatchObject({ fill: "#ff0000", rx: 20 });
    store().undo();
    expect(engine.objectFor(id)).toMatchObject({ fill: "#8b5cf6", rx: 0 });
  });
});

describe("text tool", () => {
  it("renders a text box with the layer's text properties", () => {
    store().addLayer(
      createTextLayer({
        id: "t",
        width: 500,
        props: { content: "Hello", fontFamily: "Poppins", fontSize: 40, fontWeight: 700, fontStyle: "italic", textAlign: "center", letterSpacing: 4, lineHeight: 1.5, underline: true, fill: "#ff0000" },
      }),
    );
    const obj = engine.objectFor("t");
    expect(obj).toBeInstanceOf(Textbox);
    expect(obj).toMatchObject({
      text: "Hello",
      width: 500,
      fontFamily: "Poppins",
      fontSize: 40,
      fontWeight: 700,
      fontStyle: "italic",
      textAlign: "center",
      charSpacing: 100,
      lineHeight: 1.5,
      underline: true,
      fill: "#ff0000",
    });
  });

  it("corner-scaling text scales the font size, not the box", () => {
    store().addLayer(createPresetText("heading", PAGE));
    const [text] = layers();
    if (!text || text.type !== "text") throw new Error("no text");
    const obj = engine.objectFor(text.id);
    if (!obj) throw new Error("no object");
    obj.set({ scaleX: 2, scaleY: 2 });
    engine.canvas.fire("object:modified", { target: obj });

    const scaled = layers()[0];
    if (!scaled || scaled.type !== "text") throw new Error("no text");
    expect(scaled.props.fontSize).toBe(text.props.fontSize * 2);
    expect(scaled.width).toBe(text.width * 2);
    expect(engine.objectFor(text.id)).toMatchObject({ scaleX: 1, scaleY: 1, fontSize: text.props.fontSize * 2 });
  });

  it("typing on the canvas updates the layer content as one undo step", () => {
    store().addLayer(createTextLayer({ id: "t", props: { content: "Old" } }));
    const obj = engine.objectFor("t");
    if (!(obj instanceof Textbox)) throw new Error("no textbox");
    obj.set({ text: "New text" });
    engine.canvas.fire("text:editing:exited", { target: obj as unknown as IText });
    const layer = layers()[0];
    expect(layer?.type === "text" && layer.props.content).toBe("New text");
    expect(store().undoLabel).toBeTruthy();
    store().undo();
    const restored = layers()[0];
    expect(restored?.type === "text" && restored.props.content).toBe("Old");
    expect((engine.objectFor("t") as Textbox).text).toBe("Old");
  });

  it("leaving text editing without changes adds no undo step", () => {
    store().addLayer(createTextLayer({ id: "t" }));
    const obj = engine.objectFor("t");
    if (!obj) throw new Error("no object");
    engine.canvas.fire("text:editing:exited", { target: obj as unknown as IText });
    expect(store().undoLabel).toBe("Add");
  });
});

describe("image tool", () => {
  it("draws an image layer with crop, flip and scale from the layer", () => {
    const layer = createImageLayer(
      { assetId: "a1", src: "blob:http://localhost/x", naturalWidth: 4000, naturalHeight: 3000, name: "photo" },
      PAGE,
    );
    expect(layer).toMatchObject({ width: 864, height: 648, x: 108, y: 216, name: "photo" });

    store().addLayer({ ...layer, props: { ...layer.props, crop: { x: 100, y: 50, width: 2000, height: 1500 }, flipX: true } });
    const obj = engine.objectFor(layer.id);
    expect(obj).toBeInstanceOf(FabricImage);
    expect(obj).toMatchObject({ cropX: 100, cropY: 50, width: 2000, height: 1500, flipX: true });
    expect(obj?.scaleX).toBeCloseTo(864 / 2000);
    expect(engine.serializePage()).toEqual(selectActivePage(store()));
  });

  it("places a dropped image centred on the drop point", () => {
    const layer = createImageLayer({ assetId: "a", src: "blob:x", naturalWidth: 100, naturalHeight: 50 }, PAGE, { x: 300, y: 400 });
    expect(layer).toMatchObject({ x: 250, y: 375, width: 100, height: 50 });
  });
});
