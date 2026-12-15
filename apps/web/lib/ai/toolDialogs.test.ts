import { describe, expect, it } from "vitest";
import { TOOL_DIALOGS, defaultParams } from "./toolDialogs";
import { AI_TOOLS } from "./tools";

describe("TOOL_DIALOGS", () => {
  it("has a dialog for every ready tool", () => {
    const missing = AI_TOOLS.filter((t) => t.status === "ready" && !TOOL_DIALOGS[t.id]).map((t) => t.id);
    expect(missing).toEqual([]);
  });

  it("has valid defaults for every control", () => {
    for (const [id, config] of Object.entries(TOOL_DIALOGS)) {
      for (const c of config.controls ?? []) {
        if (c.kind === "range") expect(c.default >= c.min && c.default <= c.max, `${id}.${c.key}`).toBe(true);
        if (c.kind === "select") expect(c.options.map((o) => o.value), `${id}.${c.key}`).toContain(c.default);
        if (c.kind === "color") expect(c.default, `${id}.${c.key}`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it("builds params from the defaults, without the reference image", () => {
    expect(defaultParams(TOOL_DIALOGS["upscale"]?.controls)).toEqual({ scale: "2" });
    expect(defaultParams(TOOL_DIALOGS["content-scale"]?.controls)).toEqual({ width: 0.8, height: 1 });
    expect(Object.keys(defaultParams(TOOL_DIALOGS["object-swap"]?.controls))).not.toContain("reference");
  });
});
