import { describe, expect, it } from "vitest";
import { clampCrop, cropImageLayer, dragCrop, fitAspect } from "./crop";
import { createImageLayer } from "./factories";
import type { ImageLayer } from "./project";

function photo(overrides: Partial<ImageLayer> = {}, props: Partial<ImageLayer["props"]> = {}): ImageLayer {
  const base = createImageLayer({ assetId: "a", src: "blob:x", naturalWidth: 1000, naturalHeight: 500 }, { width: 5000, height: 5000 });
  // Displayed at half size: 500 × 250 at (100, 100).
  return { ...base, x: 100, y: 100, width: 500, height: 250, ...overrides, props: { ...base.props, ...props } };
}

/** Page position of original pixel (px, py) for an (unrotated) image layer. */
function pageOf(layer: ImageLayer, px: number, py: number): { x: number; y: number } {
  const crop = layer.props.crop ?? { x: 0, y: 0, width: layer.props.naturalWidth, height: layer.props.naturalHeight };
  const sx = layer.width / crop.width;
  const sy = layer.height / crop.height;
  const lx = layer.props.flipX ? crop.x + crop.width - px : px - crop.x;
  const ly = layer.props.flipY ? crop.y + crop.height - py : py - crop.y;
  return { x: layer.x + lx * sx, y: layer.y + ly * sy };
}

describe("crop", () => {
  it("keeps the visible pixels in place and the scale unchanged", () => {
    const layer = photo();
    const cropped = cropImageLayer(layer, { x: 200, y: 100, width: 400, height: 200 });
    expect(cropped).toMatchObject({ x: 200, y: 150, width: 200, height: 100 });
    expect(cropped.props.crop).toEqual({ x: 200, y: 100, width: 400, height: 200 });
    // An original pixel inside the crop stays at the same page position.
    expect(pageOf(cropped, 300, 150)).toEqual(pageOf(layer, 300, 150));
  });

  it("works with flips", () => {
    const layer = photo({}, { flipX: true, flipY: true });
    const cropped = cropImageLayer(layer, { x: 200, y: 100, width: 400, height: 200 });
    expect(pageOf(cropped, 300, 150)).toEqual(pageOf(layer, 300, 150));
    expect(pageOf(cropped, 550, 250)).toEqual(pageOf(layer, 550, 250));
  });

  it("moves along the rotated axes when the layer is rotated", () => {
    const layer = photo({ rotation: 90 });
    const cropped = cropImageLayer(layer, { x: 200, y: 0, width: 800, height: 500 });
    // 200 original px = 100 display px to the right, which points down after a 90° rotation.
    expect(cropped.x).toBeCloseTo(100);
    expect(cropped.y).toBeCloseTo(200);
  });

  it("reset (null) restores the full image and is the inverse of a crop", () => {
    const layer = photo();
    const back = cropImageLayer(cropImageLayer(layer, { x: 200, y: 100, width: 400, height: 200 }), null);
    expect(back).toEqual(layer);
  });

  it("clamps crops inside the image", () => {
    expect(clampCrop({ x: -50, y: 400, width: 2000, height: 300 }, 1000, 500)).toEqual({ x: 0, y: 200, width: 1000, height: 300 });
  });

  it("fits an aspect ratio inside the current crop", () => {
    const square = fitAspect({ x: 0, y: 0, width: 1000, height: 500 }, 1, 1000, 500);
    expect(square).toEqual({ x: 250, y: 0, width: 500, height: 500 });
  });

  it("drags handles, with and without a locked aspect", () => {
    const start = { x: 100, y: 100, width: 400, height: 200 };
    expect(dragCrop(start, "move", 50, -20, null, 1000, 500)).toEqual({ x: 150, y: 80, width: 400, height: 200 });
    expect(dragCrop(start, "se", 100, 50, null, 1000, 500)).toEqual({ x: 100, y: 100, width: 500, height: 250 });
    expect(dragCrop(start, "nw", -50, 30, null, 1000, 500)).toEqual({ x: 50, y: 130, width: 450, height: 170 });
    const locked = dragCrop(start, "e", 200, 0, 2, 1000, 500);
    expect(locked.width / locked.height).toBeCloseTo(2);
    expect(locked.x).toBe(100);
    // Never leaves the image.
    expect(dragCrop(start, "move", 5000, 5000, null, 1000, 500)).toEqual({ x: 600, y: 300, width: 400, height: 200 });
  });
});
