import { describe, expect, it } from "vitest";
import { createImageLayer } from "@/lib/schema/factories";
import type { ImageLayer } from "@/lib/schema/project";
import { placeResult, placementFromMeta } from "./layerImage";

function layer(patch: Partial<ImageLayer> = {}, crop: ImageLayer["props"]["crop"] = null): ImageLayer {
  const base = createImageLayer({ assetId: "a", src: "blob:x", naturalWidth: 400, naturalHeight: 200 }, { width: 2000, height: 2000 });
  return { ...base, x: 100, y: 50, width: 200, height: 100, rotation: 0, ...patch, props: { ...base.props, crop } };
}

describe("placementFromMeta", () => {
  it("reads offset and scale, rejects anything else", () => {
    expect(placementFromMeta({ offset: [10, 20], scale: 1 })).toEqual({ offset: [10, 20], scale: 1 });
    expect(placementFromMeta({ offset: [10], scale: 1 })).toBeUndefined();
    expect(placementFromMeta({ offset: [10, 20], scale: 0 })).toBeUndefined();
    expect(placementFromMeta(null)).toBeUndefined();
  });
});

describe("placeResult", () => {
  it("grows the box around the original for an expanded canvas", () => {
    // 400x200 → 400x400 with 100 px added on top: display scale is 0.5.
    const box = placeResult(layer(), 400, 400, { offset: [0, 100], scale: 1 });
    expect(box).toEqual({ x: 100, y: 0, width: 200, height: 200 });
  });

  it("maps a scaled product photo so the product stays where it was", () => {
    // Product pixel p lands at 2p + (-100, -50) in a 1000x1000 result.
    const box = placeResult(layer(), 1000, 1000, { offset: [-100, -50], scale: 2 });
    expect(box.width).toBeCloseTo(250);
    expect(box.x).toBeCloseTo(100 + 25);
    expect(box.y).toBeCloseTo(50 + 12.5);
  });

  it("accounts for a crop and rotation", () => {
    const cropped = layer({ width: 100, height: 100 }, { x: 100, y: 0, width: 200, height: 200 });
    const box = placeResult(cropped, 400, 300, { offset: [0, 100], scale: 1 });
    // natural (0, 0) sits 100 px left of the crop: -50 display px; 100 px added on top: -50.
    expect(box).toEqual({ x: 50, y: 0, width: 200, height: 150 });
    const turned = placeResult(layer({ rotation: 90 }), 400, 400, { offset: [0, 100], scale: 1 });
    expect(turned.x).toBeCloseTo(150);
    expect(turned.y).toBeCloseTo(50);
  });
});
