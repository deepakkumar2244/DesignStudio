import { describe, expect, it } from "vitest";
import {
  createProject,
  parseProject,
  safeParseProject,
  type GroupLayer,
  type LayerBase,
  type Project,
  type ShapeLayer,
  type TextLayer,
} from "./project";

const base = (id: string): LayerBase => ({
  id,
  name: id,
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: "normal",
  adjustments: [],
  mask: null,
});

const textLayer: TextLayer = {
  ...base("text-1"),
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
    shadow: { color: "#00000080", blur: 4, offsetX: 2, offsetY: 2 },
    curve: 0,
  },
};

const shapeLayer: ShapeLayer = {
  ...base("shape-1"),
  type: "shape",
  props: { kind: "star", fill: "#f59e0b", stroke: { color: "#000", width: 2 }, radius: 4 },
};

function projectWith(layers: Project["pages"][number]["layers"]): Project {
  const project = createProject();
  const page = project.pages[0];
  if (!page) throw new Error("createProject must return one page");
  return { ...project, pages: [{ ...page, layers }] };
}

describe("project schema", () => {
  it("accepts a freshly created project", () => {
    const project = createProject({ name: "Poster", width: 1920, height: 1080 });
    expect(parseProject(project)).toEqual(project);
    expect(project.pages[0]?.width).toBe(1920);
  });

  it("survives a JSON round trip", () => {
    const project = projectWith([textLayer, shapeLayer]);
    const restored = parseProject(JSON.parse(JSON.stringify(project)));
    expect(restored).toEqual(project);
  });

  it("accepts nested groups", () => {
    const inner: GroupLayer = { ...base("group-inner"), type: "group", props: { children: [shapeLayer] } };
    const outer: GroupLayer = { ...base("group-outer"), type: "group", props: { children: [textLayer, inner] } };
    expect(safeParseProject(projectWith([outer])).success).toBe(true);
  });

  it("accepts image layers with non-destructive adjustments", () => {
    const project = projectWith([
      {
        ...base("img-1"),
        type: "image",
        adjustments: [
          { op: "brightness", value: 0.1 },
          { op: "preset", presetId: "warm-film", intensity: 0.8 },
        ],
        props: {
          assetId: "asset-1",
          src: "blob:http://localhost/abc",
          naturalWidth: 4000,
          naturalHeight: 3000,
          crop: { x: 0, y: 0, width: 2000, height: 1500 },
          flipX: false,
          flipY: true,
        },
      },
    ]);
    expect(safeParseProject(project).success).toBe(true);
  });

  it("rejects a project without pages", () => {
    expect(safeParseProject({ ...createProject(), pages: [] }).success).toBe(false);
  });

  it("rejects an unknown schema version", () => {
    expect(safeParseProject({ ...createProject(), version: 2 }).success).toBe(false);
  });

  it("rejects opacity outside 0..1", () => {
    expect(safeParseProject(projectWith([{ ...shapeLayer, opacity: 1.5 }])).success).toBe(false);
  });

  it("rejects invalid colors", () => {
    const bad = { ...shapeLayer, props: { ...shapeLayer.props, fill: "red" } };
    expect(safeParseProject(projectWith([bad as ShapeLayer])).success).toBe(false);
  });

  it("rejects unknown layer types", () => {
    const bad = { ...shapeLayer, type: "video" };
    expect(safeParseProject(projectWith([bad as unknown as ShapeLayer])).success).toBe(false);
  });

  it("rejects props that do not match the layer type", () => {
    const bad = { ...textLayer, props: shapeLayer.props };
    expect(safeParseProject(projectWith([bad as unknown as TextLayer])).success).toBe(false);
  });

  it("rejects adjustment values outside -1..1", () => {
    const bad = { ...shapeLayer, adjustments: [{ op: "contrast", value: 3 }] };
    expect(safeParseProject(projectWith([bad as ShapeLayer])).success).toBe(false);
  });

  it("rejects invalid nested children", () => {
    const badChild = { ...shapeLayer, visible: "yes" };
    const group = { ...base("g"), type: "group", props: { children: [badChild] } };
    expect(safeParseProject(projectWith([group as unknown as GroupLayer])).success).toBe(false);
  });

  it("parseProject throws on invalid data", () => {
    expect(() => parseProject({ foo: "bar" })).toThrow();
  });
});
