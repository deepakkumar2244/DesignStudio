import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createImageLayer, createShapeLayer } from "@/lib/schema/factories";
import { createProject, type GroupLayer, type Layer } from "@/lib/schema/project";
import { DRAFT_KEY, SaveError, clearProjectLocal, loadProjectLocal, rehydrateAssets, saveProjectLocal } from "@/lib/storage/localProject";
import { selectActivePage, useEditorStore } from "./editorStore";

const initial = useEditorStore.getState();
const store = () => useEditorStore.getState();
const layers = () => selectActivePage(store())?.layers ?? [];
const rect = (id: string, x = 10, y = 10) => createShapeLayer({ id, name: id, x, y, width: 100, height: 100 });

beforeEach(() => {
  useEditorStore.setState(initial, true);
  store().loadProject(createProject());
  window.localStorage.clear();
});

afterEach(() => vi.restoreAllMocks());

describe("clipboard, nudge, select all", () => {
  it("copies and pastes with new ids and growing offsets, as undoable steps", () => {
    store().addLayer(rect("a"));
    store().copyLayers(["a"]);
    store().pasteLayers();
    store().pasteLayers();
    const [a, p1, p2] = layers();
    expect(p1?.id).not.toBe("a");
    expect([a?.x, p1?.x, p2?.x]).toEqual([10, 30, 50]);
    expect(store().selectedLayerIds).toEqual([p2?.id]);
    store().undo();
    expect(layers()).toHaveLength(2);
  });

  it("cut removes the layer and paste brings it back", () => {
    store().addLayer(rect("a"));
    store().cutLayers(["a"]);
    expect(layers()).toHaveLength(0);
    store().pasteLayers();
    expect(layers()).toHaveLength(1);
  });

  it("nudges with arrow steps, merging repeated nudges into one undo step", () => {
    store().addLayer(rect("a"));
    store().nudgeLayers(["a"], 1, 0);
    store().nudgeLayers(["a"], 1, 0);
    store().nudgeLayers(["a"], 0, 10);
    expect(layers()[0]).toMatchObject({ x: 12, y: 20 });
    store().undo();
    expect(layers()[0]).toMatchObject({ x: 10, y: 10 });
  });

  it("does not nudge locked layers and moves group children along", () => {
    const group: GroupLayer = { ...rect("g"), type: "group", props: { children: [rect("c", 15, 15)] } };
    store().addLayer({ ...rect("locked"), locked: true });
    store().addLayer(group);
    store().nudgeLayers(["locked", "g"], 5, 0);
    const [locked, g] = layers();
    expect(locked?.x).toBe(10);
    expect(g?.type === "group" && g.props.children[0]?.x).toBe(20);
  });

  it("selects all visible layers", () => {
    store().addLayer(rect("a"));
    store().addLayer({ ...rect("b"), visible: false });
    store().addLayer(rect("c"));
    store().selectAll();
    expect(store().selectedLayerIds).toEqual(["a", "c"]);
  });

  it("renames the design as an undoable step", () => {
    store().renameProject("  Diwali poster  ");
    expect(store().project?.name).toBe("Diwali poster");
    store().undo();
    expect(store().project?.name).toBe("Untitled design");
  });
});

describe("local save", () => {
  it("saves and loads a validated project", () => {
    const project = createProject({ name: "Saved" });
    saveProjectLocal(project);
    expect(loadProjectLocal()).toEqual(project);
    clearProjectLocal();
    expect(loadProjectLocal()).toBeNull();
  });

  it("ignores corrupt or invalid drafts", () => {
    window.localStorage.setItem(DRAFT_KEY, "{not json");
    expect(loadProjectLocal()).toBeNull();
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, pages: [] }));
    expect(loadProjectLocal()).toBeNull();
  });

  it("refuses to save invalid data and reports a full storage", () => {
    expect(() => saveProjectLocal({ ...createProject(), pages: [] })).toThrow();
    const full = { setItem: () => { throw new DOMException("full", "QuotaExceededError"); } } as unknown as Storage;
    expect(() => saveProjectLocal(createProject(), full)).toThrow(SaveError);
  });

  it("re-creates image URLs from stored originals after a reload", async () => {
    const image = createImageLayer({ assetId: "asset-1", src: "blob:http://old/1", naturalWidth: 10, naturalHeight: 10 }, { width: 100, height: 100 });
    const missing = createImageLayer({ assetId: "gone", src: "blob:http://old/2", naturalWidth: 10, naturalHeight: 10 }, { width: 100, height: 100 });
    const group: GroupLayer = { ...rect("g"), type: "group", props: { children: [image] } };
    const project = createProject();
    const withLayers = { ...project, pages: [{ ...project.pages[0]!, layers: [group, missing] as Layer[] }] };

    const createObjectURL = vi.fn(() => "blob:http://new/1");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL }));
    const lookup = vi.fn(async (id: string) => (id === "asset-1" ? new Blob(["x"]) : undefined));

    const restored = await rehydrateAssets(withLayers, lookup);
    const [g, m] = restored.pages[0]!.layers;
    expect(g?.type === "group" && g.props.children[0]?.type === "image" && g.props.children[0].props.src).toBe("blob:http://new/1");
    expect(m?.type === "image" && m.props.src).toBe("blob:http://old/2");
  });
});
