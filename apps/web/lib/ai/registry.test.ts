import { describe, expect, it } from "vitest";
import { bannedReason, filesFor, formatBytes, getModel, parseRegistry, registry, webSize } from "./registry";

describe("model registry", () => {
  it("loads the shared registry and every license is commercial-safe", () => {
    expect(registry.models.length).toBeGreaterThanOrEqual(10);
    for (const m of registry.models) {
      expect(registry.allowedLicenses).toContain(m.license);
      expect(bannedReason(m.id)).toBeNull();
      expect(bannedReason(m.name)).toBeNull();
    }
  });

  it("knows the banned models", () => {
    expect(bannedReason("briaai/RMBG-2.0")).toMatch(/non-commercial/);
    expect(bannedReason("CodeFormer")).toMatch(/non-commercial/);
    expect(bannedReason("ultralytics/yolov8n")).toMatch(/AGPL/);
  });

  it("splits files by target", () => {
    const sam = getModel("sam2.1-tiny");
    const web = filesFor(sam, "web").map((f) => f.path);
    const server = filesFor(sam, "server").map((f) => f.path);
    expect(web).toEqual(["sam2.1-tiny/prompt_encoder_mask_decoder.onnx", "sam2.1-tiny/prompt_encoder_mask_decoder.onnx_data"]);
    expect(server).toHaveLength(4);
    expect(webSize(getModel("lama"))).toBe(0); // server only
  });

  it("rejects paths that escape the models folder and non-https urls", () => {
    const base = structuredClone(registry);
    const bad = structuredClone(base);
    bad.models[0]!.files[0]!.path = "../secrets";
    expect(() => parseRegistry(bad)).toThrow();
    const http = structuredClone(base);
    http.models[0]!.files[0]!.url = "http://example.com/x.onnx";
    expect(() => parseRegistry(http)).toThrow();
  });

  it("formats sizes", () => {
    expect(formatBytes(4_574_861)).toBe("4.6 MB");
    expect(formatBytes(224_005_088)).toBe("224 MB");
    expect(formatBytes(45_999)).toBe("46 KB");
  });
});
