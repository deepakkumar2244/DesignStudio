import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindEngineToStore, createEngineEvents } from "@/lib/engine/bindEngine";
import { FabricEngine } from "@/lib/engine/fabric/FabricEngine";
import { createShapeLayer } from "@/lib/schema/factories";
import { createProject } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "./editorStore";

const initial = useEditorStore.getState();
const store = () => useEditorStore.getState();
const layers = () => selectActivePage(store())?.layers ?? [];
const ids = () => layers().map((l) => l.id);
const rect = (id: string, x: number, y: number) => createShapeLayer({ id, name: id, x, y, width: 100, height: 100 });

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
  store().addLayer(rect("a", 100, 100));
  store().addLayer(rect("b", 300, 200));
  store().addLayer(rect("c", 600, 400));
});

afterEach(() => {
  unbind();
  engine.dispose();
  document.body.replaceChildren();
});

describe("layers in the store", () => {
  it("groups with an exact box, ungroups, and both are undoable", () => {
    store().groupLayers(["a", "c"]);
    const [b, group] = layers();
    expect(b?.id).toBe("b");
    expect(group).toMatchObject({ type: "group", x: 100, y: 100, width: 600, height: 400 });
    expect(store().selectedLayerIds).toEqual([group?.id]);
    // Store and canvas agree on the group.
    expect(engine.serializePage()).toEqual(selectActivePage(store()));

    store().ungroupLayers([group?.id ?? ""]);
    expect(ids()).toEqual(["b", "a", "c"]);
    expect(store().selectedLayerIds).toEqual(["a", "c"]);

    store().undo();
    expect(layers().map((l) => l.type)).toEqual(["shape", "group"]);
    store().undo();
    expect(ids()).toEqual(["a", "b", "c"]);
  });

  it("a moved group moves its children", () => {
    store().groupLayers(["a", "b"]);
    const group = layers().find((l) => l.type === "group");
    const obj = engine.objectFor(group?.id ?? "");
    if (!obj || !group) throw new Error("no group");
    obj.set({ left: obj.left + 50 });
    obj.setCoords();
    engine.canvas.fire("object:modified", { target: obj });
    const moved = layers().find((l) => l.type === "group");
    expect(moved?.type === "group" && moved.props.children.map((c) => c.x)).toEqual([150, 350]);
  });

  it("duplicates above the original and selects the copy", () => {
    store().duplicateLayers(["a"]);
    expect(ids()[1]).not.toBe("b");
    expect(layers()[1]).toMatchObject({ name: "a copy", x: 120, y: 120 });
    expect(store().selectedLayerIds).toEqual([layers()[1]?.id]);
    expect(engine.getLayerIds()).toEqual(ids());
  });

  it("hides, locks and renames layers as undoable steps", () => {
    store().setLayerVisible("a", false);
    store().setLayerLocked("b", true);
    store().renameLayer("c", "  Logo  ");
    expect(layers().map((l) => [l.visible, l.locked, l.name])).toEqual([
      [false, false, "a"],
      [true, true, "b"],
      [true, false, "Logo"],
    ]);
    expect(engine.objectFor("a")?.visible).toBe(false);
    expect(engine.objectFor("b")?.lockMovementX).toBe(true);

    // Locked layers are not deleted.
    store().removeLayers(["b"]);
    expect(ids()).toContain("b");

    store().undo();
    store().undo();
    store().undo();
    expect(layers().map((l) => [l.visible, l.locked, l.name])).toEqual([
      [true, false, "a"],
      [true, false, "b"],
      [true, false, "c"],
    ]);
  });

  it("reorders, arranges, aligns and distributes", () => {
    store().moveLayer("c", 0);
    expect(ids()).toEqual(["c", "a", "b"]);
    store().arrangeLayers(["c"], "front");
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(engine.getLayerIds()).toEqual(["a", "b", "c"]);

    store().alignLayers(["a", "b", "c"], "top");
    expect(layers().map((l) => l.y)).toEqual([100, 100, 100]);
    store().distributeLayers(["a", "b", "c"], "horizontal");
    expect(layers().map((l) => l.x)).toEqual([100, 350, 600]);
    expect(store().undoLabel).toBe("Distribute");
  });

  it("snaps a dragged object to the page edge and shows a guide", () => {
    const obj = engine.objectFor("a");
    if (!obj) throw new Error("no object");
    obj.set({ left: 3, top: 500 });
    engine.snap(obj);
    expect(obj.left).toBe(0);
    expect(engine.getGuides().some((g) => g.orientation === "vertical" && g.position === 0)).toBe(true);

    store().toggleView("snapping");
    obj.set({ left: 3 });
    engine.snap(obj);
    expect(obj.left).toBe(3);
  });
});
