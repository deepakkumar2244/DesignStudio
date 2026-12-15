import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindEngineToStore, createEngineEvents } from "@/lib/engine/bindEngine";
import { FabricEngine } from "@/lib/engine/fabric/FabricEngine";
import { createShapeLayer } from "@/lib/schema/factories";
import { createProject, type Layer } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "./editorStore";

const initial = useEditorStore.getState();
const store = () => useEditorStore.getState();
const layers = () => selectActivePage(store())?.layers ?? [];
const ids = () => layers().map((l) => l.id);
const rect = (id: string, extra: Partial<Layer> = {}) => createShapeLayer({ id, name: id, x: 10, y: 20, ...extra } as Parameters<typeof createShapeLayer>[0]);

beforeEach(() => {
  useEditorStore.setState(initial, true);
  store().loadProject(createProject());
});

afterEach(() => {
  document.body.replaceChildren();
});

describe("undo/redo in the editor store", () => {
  it("add → undo → redo", () => {
    store().addLayer(rect("a"));
    expect(ids()).toEqual(["a"]);
    expect(store()).toMatchObject({ canUndo: true, canRedo: false, undoLabel: "Add" });

    store().undo();
    expect(ids()).toEqual([]);
    expect(store().selectedLayerIds).toEqual([]);
    expect(store()).toMatchObject({ canUndo: false, canRedo: true });

    store().redo();
    expect(ids()).toEqual(["a"]);
    expect(store().selectedLayerIds).toEqual(["a"]);
  });

  it("delete is undoable and restores the layer at the same position and selection", () => {
    store().addLayer(rect("a"));
    store().addLayer(rect("b"));
    store().addLayer(rect("c"));
    store().setSelection(["b"]);
    store().removeLayers(["b"]);
    expect(ids()).toEqual(["a", "c"]);
    expect(store().selectedLayerIds).toEqual([]);
    expect(store().undoLabel).toBe("Delete");

    store().undo();
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(store().selectedLayerIds).toEqual(["b"]);
  });

  it("move, resize and rotate are separate, named undo steps", () => {
    store().addLayer(rect("a"));
    const a = layers()[0];
    if (!a) throw new Error("missing layer");

    store().replaceLayers([{ ...a, x: 100 }]);
    expect(store().undoLabel).toBe("Move");
    store().replaceLayers([{ ...a, x: 100, width: 300 }]);
    expect(store().undoLabel).toBe("Resize");
    store().replaceLayers([{ ...a, x: 100, width: 300, rotation: 45 }]);
    expect(store().undoLabel).toBe("Rotate");

    store().undo();
    expect(layers()[0]).toMatchObject({ x: 100, width: 300, rotation: 0 });
    store().undo();
    expect(layers()[0]).toMatchObject({ x: 100, width: a.width });
    store().undo();
    expect(layers()[0]).toEqual(a);
  });

  it("style changes are commands and slider drags merge into one step", () => {
    store().addLayer(rect("a"));
    const setOpacity = (opacity: number) => store().updateLayers(["a"], (l) => ({ ...l, opacity }), "Opacity", "opacity:a");
    setOpacity(0.9);
    setOpacity(0.7);
    setOpacity(0.5);
    expect(layers()[0]?.opacity).toBe(0.5);

    store().undo();
    expect(layers()[0]?.opacity).toBe(1);
    store().undo();
    expect(ids()).toEqual([]);
  });

  it("a change that does nothing does not create an undo step", () => {
    store().addLayer(rect("a"));
    store().removeLayers(["missing"]);
    store().updateLayers(["a"], (l) => l);
    store().undo();
    expect(ids()).toEqual([]);
    expect(store().canUndo).toBe(false);
  });

  it("a new change clears redo", () => {
    store().addLayer(rect("a"));
    store().undo();
    store().addLayer(rect("b"));
    expect(store().canRedo).toBe(false);
    store().redo();
    expect(ids()).toEqual(["b"]);
  });

  it("keeps the last 100 steps", () => {
    for (let i = 0; i < 120; i++) store().addLayer(rect(`l${i}`));
    let undone = 0;
    while (store().canUndo) {
      store().undo();
      undone += 1;
    }
    expect(undone).toBe(100);
    expect(ids()).toHaveLength(20);
  });

  it("loading a project clears the history", () => {
    store().addLayer(rect("a"));
    store().loadProject(createProject());
    expect(store()).toMatchObject({ canUndo: false, canRedo: false });
  });

  it("undoing a canvas move puts the object back on the canvas", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const engine = new FabricEngine(container, createEngineEvents(useEditorStore));
    store().setViewport({ width: 800, height: 600 });
    const unbind = bindEngineToStore(engine, useEditorStore);

    store().addLayer(rect("a", { x: 10, y: 20 }));
    const obj = engine.objectFor("a");
    if (!obj) throw new Error("missing object");
    obj.set({ left: 400, top: 300 });
    obj.setCoords();
    engine.canvas.fire("object:modified", { target: obj });
    expect(layers()[0]).toMatchObject({ x: 400, y: 300 });

    store().undo();
    expect(layers()[0]).toMatchObject({ x: 10, y: 20 });
    expect(engine.objectFor("a")).toMatchObject({ left: 10, top: 20 });
    expect(engine.serializePage()).toEqual(selectActivePage(store()));

    store().undo();
    expect(engine.getLayerIds()).toEqual([]);
    store().redo();
    store().redo();
    expect(engine.objectFor("a")).toMatchObject({ left: 400, top: 300 });

    unbind();
    engine.dispose();
  });
});
