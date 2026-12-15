import { describe, expect, it } from "vitest";
import { dropIndex } from "@/components/editor/panels/LayersPanel";
import { computeSnap, rulerStep } from "@/lib/engine/snapping";
import { alignLayers, distributeLayers } from "./align";
import { createShapeLayer } from "./factories";
import { cloneLayer, layerBounds, translateLayer } from "./geometry";
import * as ops from "./ops";
import { createProject, type GroupLayer, type Page } from "./project";

const rect = (id: string, x: number, y: number, w = 100, h = 100) =>
  createShapeLayer({ id, name: id, x, y, width: w, height: h });

function page(...ids: string[]): Page {
  const base = createProject().pages[0];
  if (!base) throw new Error("no page");
  return { ...base, layers: ids.map((id, i) => rect(id, i * 10, 0)) };
}
const order = (p: Page) => p.layers.map((l) => l.id);

describe("stacking order", () => {
  it("moves a layer to an index", () => {
    expect(order(ops.moveLayerTo(page("a", "b", "c"), "a", 2))).toEqual(["b", "c", "a"]);
    expect(order(ops.moveLayerTo(page("a", "b", "c"), "c", 0))).toEqual(["c", "a", "b"]);
    const p = page("a", "b");
    expect(ops.moveLayerTo(p, "a", 0)).toBe(p);
  });

  it("brings forward / sends backward one step, keeping blocks together", () => {
    expect(order(ops.arrangeLayers(page("a", "b", "c", "d"), ["a", "b"], "forward"))).toEqual(["c", "a", "b", "d"]);
    expect(order(ops.arrangeLayers(page("a", "b", "c", "d"), ["c", "d"], "backward"))).toEqual(["a", "c", "d", "b"]);
    expect(order(ops.arrangeLayers(page("a", "b", "c", "d"), ["b"], "front"))).toEqual(["a", "c", "d", "b"]);
    expect(order(ops.arrangeLayers(page("a", "b", "c", "d"), ["c"], "back"))).toEqual(["c", "a", "b", "d"]);
    const p = page("a", "b");
    expect(ops.arrangeLayers(p, ["b"], "forward")).toBe(p);
  });

  it("computes the drop index for the layers panel", () => {
    // stack a(0) b(1) c(2): dragging a above c → top; dragging c below a → bottom
    expect(dropIndex(0, 2, "above")).toBe(2);
    expect(dropIndex(2, 0, "below")).toBe(0);
    expect(dropIndex(2, 0, "above")).toBe(1);
    expect(dropIndex(0, 2, "below")).toBe(1);
  });
});

describe("group and duplicate ops", () => {
  it("groups layers at the position of the top-most one and ungroups back", () => {
    const p = page("a", "b", "c", "d");
    const children = p.layers.filter((l) => l.id === "b" || l.id === "d");
    const group: GroupLayer = { ...rect("g", 0, 0), type: "group", props: { children } };
    const grouped = ops.groupLayers(p, ["b", "d"], group);
    expect(order(grouped)).toEqual(["a", "c", "g"]);
    expect(order(ops.ungroupLayer(grouped, "g"))).toEqual(["a", "c", "b", "d"]);
  });

  it("inserts copies above their originals with fresh ids", () => {
    const p = page("a", "b");
    const original = p.layers[0];
    if (!original) throw new Error("no layer");
    const copy = cloneLayer(original, 20, 20);
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({ x: original.x + 20, y: original.y + 20 });
    expect(order(ops.insertCopies(p, [{ afterId: "a", layer: copy }]))).toEqual(["a", copy.id, "b"]);
  });

  it("moves group children with the group", () => {
    const group: GroupLayer = { ...rect("g", 0, 0), type: "group", props: { children: [rect("c", 5, 5)] } };
    const moved = translateLayer(group, 10, 20);
    expect(moved.props.children[0]).toMatchObject({ x: 15, y: 25 });
  });
});

describe("align and distribute", () => {
  const P = { width: 1000, height: 800 };

  it("aligns a single layer to the page", () => {
    const [l] = alignLayers([rect("a", 10, 10)], "center", P);
    expect(l).toMatchObject({ x: 450 });
    const [b] = alignLayers([rect("a", 10, 10)], "bottom", P);
    expect(b).toMatchObject({ y: 700 });
  });

  it("aligns several layers to their combined bounds, skipping locked ones", () => {
    const layers = [rect("a", 10, 0), rect("b", 300, 50, 50, 50), { ...rect("c", 600, 0), locked: true }];
    const result = alignLayers(layers, "right", P);
    expect(result.map((l) => layerBounds(l).right)).toEqual([700, 700, 700]);
    expect(result[2]).toBe(layers[2]);
    const top = alignLayers(layers, "top", P);
    expect(top.map((l) => l.y)).toEqual([0, 0, 0]);
  });

  it("aligns using the rotated bounds", () => {
    const rotated = { ...rect("r", 100, 100, 100, 100), rotation: 45 };
    const [l] = alignLayers([rotated], "left", P);
    if (!l) throw new Error("no layer");
    expect(layerBounds(l).left).toBeCloseTo(0);
  });

  it("distributes with equal gaps, keeping the ends", () => {
    const layers = [rect("a", 0, 0, 100), rect("b", 150, 0, 50), rect("c", 900, 0, 100)];
    const [a, b, c] = distributeLayers(layers, "horizontal");
    expect(a?.x).toBe(0);
    expect(c?.x).toBe(900);
    // span 1000, sizes 250 → gaps 375
    expect(b?.x).toBe(475);
    expect(distributeLayers(layers.slice(0, 2), "horizontal")).toEqual(layers.slice(0, 2));
  });
});

describe("snapping", () => {
  const pageBox = { left: 0, top: 0, right: 1000, bottom: 800 };

  it("snaps edges and centres within the threshold and returns guides", () => {
    const moving = { left: 3, top: 397, right: 103, bottom: 497 };
    const other = { left: 500, top: 300, right: 600, bottom: 400 };
    const { dx, dy, guides } = computeSnap(moving, [pageBox, other], 6);
    expect(dx).toBe(-3); // left edge → page left
    expect(dy).toBe(3); // top edge → other's bottom (400)
    expect(guides.map((g) => [g.orientation, g.position])).toEqual([
      ["vertical", 0],
      ["horizontal", 400],
    ]);
  });

  it("does nothing outside the threshold", () => {
    const { dx, dy, guides } = computeSnap({ left: 20, top: 20, right: 120, bottom: 120 }, [pageBox], 6);
    expect([dx, dy, guides.length]).toEqual([0, 0, 0]);
  });

  it("snaps a centre to the page centre", () => {
    const { dx } = computeSnap({ left: 448, top: 20, right: 548, bottom: 120 }, [pageBox], 6);
    expect(dx).toBe(2);
  });

  it("picks readable ruler steps", () => {
    expect(rulerStep(1)).toBe(50);
    expect(rulerStep(0.5)).toBe(100);
    expect(rulerStep(0.1)).toBe(500);
    expect(rulerStep(4)).toBe(20);
  });
});
