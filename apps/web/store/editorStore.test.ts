import { beforeEach, describe, expect, it } from "vitest";
import { createShapeLayer } from "@/lib/schema/factories";
import { createProject } from "@/lib/schema/project";
import { MAX_ZOOM, MIN_ZOOM, clampZoom, fitZoom, selectActivePage, useEditorStore } from "./editorStore";

const initial = useEditorStore.getState();

beforeEach(() => {
  useEditorStore.setState(initial, true);
});

function loadWithViewport(width = 1096, height = 1096, page = { width: 2000, height: 2000 }) {
  useEditorStore.getState().loadProject(createProject(page));
  useEditorStore.getState().setViewport({ width, height });
}

const layers = () => selectActivePage(useEditorStore.getState())?.layers ?? [];

describe("zoom and pan", () => {
  it("limits zoom to 10%–500%", () => {
    expect(MIN_ZOOM).toBe(0.1);
    expect(MAX_ZOOM).toBe(5);
    expect(clampZoom(100)).toBe(5);
    expect(clampZoom(0)).toBe(0.1);
    expect(clampZoom(Number.NaN)).toBe(1);

    loadWithViewport();
    const { setZoom, zoomIn, zoomOut } = useEditorStore.getState();
    setZoom(9);
    expect(useEditorStore.getState().zoom).toBe(5);
    zoomIn();
    expect(useEditorStore.getState().zoom).toBe(5);
    setZoom(0.01);
    expect(useEditorStore.getState().zoom).toBe(0.1);
    zoomOut();
    expect(useEditorStore.getState().zoom).toBe(0.1);
  });

  it("fits a page inside the viewport with padding", () => {
    expect(fitZoom({ width: 1000, height: 500 }, { width: 1096, height: 2000 })).toBeCloseTo(1);
    expect(fitZoom({ width: 2000, height: 2000 }, { width: 1096, height: 1096 })).toBeCloseTo(0.5);
  });

  it("fits and centres the page on the first viewport measurement", () => {
    loadWithViewport(1096, 1096);
    const { zoom, pan } = useEditorStore.getState();
    expect(zoom).toBeCloseTo(0.5);
    expect(pan.x).toBeCloseTo((1096 - 2000 * 0.5) / 2);
    expect(pan.y).toBeCloseTo((1096 - 2000 * 0.5) / 2);
  });

  it("zoomAt keeps the point under the pointer fixed", () => {
    loadWithViewport();
    const s0 = useEditorStore.getState();
    const point = { x: 200, y: 300 };
    const pagePoint = { x: (point.x - s0.pan.x) / s0.zoom, y: (point.y - s0.pan.y) / s0.zoom };
    s0.zoomAt(1.7, point);
    const s1 = useEditorStore.getState();
    expect(s1.zoom).toBe(1.7);
    expect(pagePoint.x * s1.zoom + s1.pan.x).toBeCloseTo(point.x);
    expect(pagePoint.y * s1.zoom + s1.pan.y).toBeCloseTo(point.y);
  });

  it("slider zoom keeps the viewport centre fixed", () => {
    loadWithViewport(1000, 800);
    const s0 = useEditorStore.getState();
    const centre = { x: (500 - s0.pan.x) / s0.zoom, y: (400 - s0.pan.y) / s0.zoom };
    s0.setZoom(2);
    const s1 = useEditorStore.getState();
    expect((500 - s1.pan.x) / s1.zoom).toBeCloseTo(centre.x);
    expect((400 - s1.pan.y) / s1.zoom).toBeCloseTo(centre.y);
  });

  it("pans and keeps the view centred when the canvas area resizes", () => {
    loadWithViewport(1000, 800);
    const { pan } = useEditorStore.getState();
    useEditorStore.getState().panBy(10, -20);
    expect(useEditorStore.getState().pan).toEqual({ x: pan.x + 10, y: pan.y - 20 });
    useEditorStore.getState().setViewport({ width: 1200, height: 800 });
    expect(useEditorStore.getState().pan).toEqual({ x: pan.x + 110, y: pan.y - 20 });
  });
});

describe("project and layers", () => {
  it("loads a valid project and selects its first page", () => {
    const project = createProject();
    useEditorStore.getState().loadProject(project);
    const state = useEditorStore.getState();
    expect(state.project?.id).toBe(project.id);
    expect(state.activePageId).toBe(project.pages[0]?.id);
  });

  it("refuses to load an invalid project", () => {
    expect(() => useEditorStore.getState().loadProject({ version: 1 })).toThrow();
    expect(useEditorStore.getState().project).toBeNull();
  });

  it("adds, replaces and removes layers immutably", () => {
    useEditorStore.getState().loadProject(createProject());
    const before = useEditorStore.getState().project;
    const a = createShapeLayer({ id: "a" });
    const b = createShapeLayer({ id: "b" });
    useEditorStore.getState().addLayer(a);
    useEditorStore.getState().addLayer(b, 0);
    expect(layers().map((l) => l.id)).toEqual(["b", "a"]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(["b"]);
    expect(before?.pages[0]?.layers).toEqual([]);

    useEditorStore.getState().replaceLayers([{ ...a, x: 99 }]);
    expect(layers().find((l) => l.id === "a")?.x).toBe(99);

    useEditorStore.getState().removeLayers(["b"]);
    expect(layers().map((l) => l.id)).toEqual(["a"]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([]);
  });

  it("ignores selection of unknown layers", () => {
    useEditorStore.getState().loadProject(createProject());
    useEditorStore.getState().addLayer(createShapeLayer({ id: "a" }));
    useEditorStore.getState().setSelection(["a", "missing"]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(["a"]);
  });
});

describe("left panel", () => {
  it("toggles the visible tab", () => {
    const { toggleLeftTab } = useEditorStore.getState();
    toggleLeftTab("text");
    expect(useEditorStore.getState().leftTab).toBe("text");
    toggleLeftTab("text");
    expect(useEditorStore.getState().leftTab).toBeNull();
  });

  it("opens (not closes) the default tab on phones, where it is hidden", () => {
    expect(useEditorStore.getState()).toMatchObject({ leftTab: "edit", leftTabSource: "default" });
    useEditorStore.getState().toggleLeftTab("edit", false);
    expect(useEditorStore.getState()).toMatchObject({ leftTab: "edit", leftTabSource: "user" });
    useEditorStore.getState().toggleLeftTab("edit", true);
    expect(useEditorStore.getState().leftTab).toBeNull();
  });
});

describe("resizePage", () => {
  it("changes the size in one undo step and keeps the design centred", () => {
    loadWithViewport(1000, 1000, { width: 1000, height: 1000 });
    useEditorStore.getState().addLayer(createShapeLayer({ id: "a", x: 100, y: 200 }));
    useEditorStore.getState().resizePage(1200, 800);
    const page = selectActivePage(useEditorStore.getState());
    expect(page).toMatchObject({ width: 1200, height: 800 });
    expect(layers()[0]).toMatchObject({ x: 200, y: 100 });
    useEditorStore.getState().undo();
    expect(selectActivePage(useEditorStore.getState())).toMatchObject({ width: 1000, height: 1000 });
    expect(layers()[0]).toMatchObject({ x: 100, y: 200 });
  });

  it("clamps to a valid size and ignores no-op changes", () => {
    loadWithViewport(1000, 1000, { width: 500, height: 500 });
    useEditorStore.getState().resizePage(500, 500);
    expect(useEditorStore.getState().canUndo).toBe(false);
    useEditorStore.getState().resizePage(0, 99_999);
    expect(selectActivePage(useEditorStore.getState())).toMatchObject({ width: 1, height: 10_000 });
  });
});
