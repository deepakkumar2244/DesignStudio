import { describe, expect, it } from "vitest";
import { findFont, googleFontCssUrl } from "@/lib/fonts/googleFonts";
import { layerCenter, rotateAroundCenter } from "./geometry";

describe("rotateAroundCenter", () => {
  it("keeps the centre of the layer fixed", () => {
    const box = { x: 100, y: 50, width: 200, height: 100, rotation: 0 };
    const before = layerCenter(box);
    for (const rotation of [30, 90, 180, 275]) {
      const rotated = rotateAroundCenter(box, rotation);
      expect(rotated.rotation).toBe(rotation);
      const after = layerCenter(rotated);
      expect(after.x).toBeCloseTo(before.x, 2);
      expect(after.y).toBeCloseTo(before.y, 2);
    }
  });
});

describe("Google Fonts", () => {
  it("requests only styles the family has", () => {
    const poppins = findFont("Poppins");
    const bebas = findFont("Bebas Neue");
    const oswald = findFont("Oswald");
    if (!poppins || !bebas || !oswald) throw new Error("missing fonts");
    expect(googleFontCssUrl(poppins)).toBe(
      "https://fonts.googleapis.com/css2?family=Poppins:ital,wght@0,400;0,700;1,400;1,700&display=swap",
    );
    expect(googleFontCssUrl(oswald)).toBe("https://fonts.googleapis.com/css2?family=Oswald:wght@400;700&display=swap");
    expect(googleFontCssUrl(bebas)).toBe("https://fonts.googleapis.com/css2?family=Bebas+Neue&display=swap");
  });
});
