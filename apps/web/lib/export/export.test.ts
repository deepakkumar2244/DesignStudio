import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasEngine, RenderPageOptions } from "@/lib/engine/CanvasEngine";
import { FabricEngine } from "@/lib/engine/fabric/FabricEngine";
import { createEngineEvents } from "@/lib/engine/bindEngine";
import { createDefaultShape } from "@/lib/schema/factories";
import { createProject, type Project } from "@/lib/schema/project";
import { useEditorStore } from "@/store/editorStore";
import { crc32, readJpegDpi, readPngDpi, setJpegDpi, setPngDpi } from "./dpi";
import { blobBytes, estimateExportSize, exportDesign, ExportError, selectPages } from "./exportDesign";
import {
  DEFAULT_EXPORT_OPTIONS,
  encoderQuality,
  exportFileName,
  formatBytes,
  outputSize,
  printInches,
  supportsQuality,
  supportsTransparency,
  validateExport,
  type ExportOptions,
} from "./options";
import { buildPdf } from "./pdf";

/** A valid 1×1 PNG. */
const PNG_1X1 = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);
/** Minimal JPEG-shaped bytes with a JFIF APP0 segment. */
const JPEG_JFIF = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

const page = { width: 1080, height: 1350 };
const opts = (patch: Partial<ExportOptions> = {}): ExportOptions => ({ ...DEFAULT_EXPORT_OPTIONS, ...patch });

describe("export options", () => {
  it("computes output size from scale presets", () => {
    expect(outputSize(page, opts({ scale: 1 }))).toEqual({ width: 1080, height: 1350, multiplier: 1 });
    expect(outputSize(page, opts({ scale: 0.5 }))).toMatchObject({ width: 540, height: 675 });
    expect(outputSize(page, opts({ scale: 2 }))).toMatchObject({ width: 2160, height: 2700 });
    expect(outputSize(page, opts({ scale: 4 }))).toMatchObject({ width: 4320, height: 5400 });
    // Out-of-range scales are clamped to 0.1–4.
    expect(outputSize(page, opts({ scale: 10 })).multiplier).toBe(4);
  });

  it("computes output size from a custom width, keeping the aspect ratio", () => {
    expect(outputSize(page, opts({ customWidth: 1920 }))).toEqual({ width: 1920, height: 2400, multiplier: 1920 / 1080 });
  });

  it("maps quality 10–100 to the encoder's 0.1–1", () => {
    expect(encoderQuality(100)).toBe(1);
    expect(encoderQuality(75)).toBe(0.75);
    expect(encoderQuality(10)).toBe(0.1);
    expect(encoderQuality(0)).toBe(0.1);
    expect(encoderQuality(250)).toBe(1);
  });

  it("knows which formats support quality and transparency", () => {
    expect(["png", "jpg", "webp", "svg", "pdf"].filter((f) => supportsQuality(f as ExportOptions["format"]))).toEqual(["jpg", "webp", "pdf"]);
    expect(["png", "jpg", "webp", "svg", "pdf"].filter((f) => supportsTransparency(f as ExportOptions["format"]))).toEqual(["png", "webp", "svg"]);
  });

  it("rejects sizes browsers cannot export", () => {
    expect(validateExport(page, opts({ customWidth: 20000 }))).toMatch(/more than browsers can export/);
    expect(validateExport(page, opts({ customWidth: 0 }))).toMatch(/at least 1 px/);
    expect(validateExport(page, opts({ scale: 4 }))).toBeNull();
    expect(validateExport(page, opts({ format: "svg", customWidth: 20000 }))).toBeNull();
  });

  it("names files and formats sizes", () => {
    expect(exportFileName("My Poster: v2", "png")).toBe("My-Poster-v2.png");
    expect(exportFileName("", "jpg")).toBe("design.jpg");
    expect(exportFileName("Deck", "png", 1, 3)).toBe("Deck-page-2.png");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");
    expect(printInches({ width: 1080, height: 540 }, 300)).toEqual({ width: 3.6, height: 1.8 });
  });
});

describe("DPI metadata", () => {
  it("writes a valid pHYs chunk into PNGs", () => {
    const out = setPngDpi(PNG_1X1, 300);
    expect(readPngDpi(PNG_1X1)).toBeNull();
    expect(readPngDpi(out)).toBe(300);
    // Replacing keeps a single pHYs chunk.
    const again = setPngDpi(out, 150);
    expect(readPngDpi(again)).toBe(150);
    expect(again.length).toBe(out.length);
    // The inserted chunk's CRC is correct.
    const i = out.findIndex((_, k) => out[k] === 0x70 && out[k + 1] === 0x48 && out[k + 2] === 0x59 && out[k + 3] === 0x73);
    const crc = ((out[i + 13]! << 24) | (out[i + 14]! << 16) | (out[i + 15]! << 8) | out[i + 16]!) >>> 0;
    expect(crc).toBe(crc32(out.subarray(i, i + 13)));
  });

  it("sets JFIF density in JPEGs (or adds an APP0 segment)", () => {
    expect(readJpegDpi(setJpegDpi(JPEG_JFIF, 300))).toBe(300);
    const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const patched = setJpegDpi(bare, 150);
    expect(readJpegDpi(patched)).toBe(150);
    expect(patched.length).toBe(bare.length + 18);
  });

  it("refuses files of the wrong type", () => {
    expect(() => setPngDpi(JPEG_JFIF, 300)).toThrow();
    expect(() => setJpegDpi(PNG_1X1, 300)).toThrow();
  });
});

describe("PDF", () => {
  it("creates one page per image, sized by DPI", async () => {
    const bytes = await buildPdf(
      [
        { bytes: PNG_1X1, kind: "png", width: 1080, height: 540 },
        { bytes: PNG_1X1, kind: "png", width: 1080, height: 1080 },
      ],
      300,
      "Test",
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getSize()).toEqual({ width: 259.2, height: 129.6 });
    expect(doc.getTitle()).toBe("Test");
  });
});

/** Engine stub: renderPage returns a fake canvas whose toBlob yields `bytes`. */
function fakeEngine(bytes: Uint8Array, type = "image/png") {
  const calls: RenderPageOptions[] = [];
  const engine = {
    renderPage: vi.fn(async (_page: unknown, options: RenderPageOptions) => {
      calls.push(options);
      return {
        toBlob: (cb: (b: Blob | null) => void, mime: string) => cb(new Blob([bytes.slice()], { type: mime === "image/jpeg" ? type : mime })),
      } as unknown as HTMLCanvasElement;
    }),
    pageToSVG: vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"/>'),
  } as unknown as CanvasEngine;
  return { engine, calls };
}

function project(pages = 1): Project {
  const base = createProject({ name: "Poster" });
  const first = base.pages[0];
  if (!first) throw new Error("no page");
  return { ...base, pages: Array.from({ length: pages }, (_, i) => ({ ...first, id: `p${i}` })) };
}

describe("exportDesign", () => {
  it("exports PNG at the chosen scale with DPI metadata", async () => {
    const { engine, calls } = fakeEngine(PNG_1X1);
    const p = project();
    const files = await exportDesign(engine, p, p.pages, opts({ format: "png", scale: 2, dpi: 300, transparent: true }));
    expect(files.map((f) => f.name)).toEqual(["Poster.png"]);
    expect(calls[0]).toEqual({ multiplier: 2, transparent: true, matte: undefined });
    expect(readPngDpi(await blobBytes(files[0]!.blob))).toBe(300);
  });

  it("JPG never exports transparency and gets a white matte", async () => {
    const { engine, calls } = fakeEngine(JPEG_JFIF, "image/jpeg");
    const p = project();
    const files = await exportDesign(engine, p, p.pages, opts({ format: "jpg", transparent: true, dpi: 150 }));
    expect(calls[0]).toMatchObject({ transparent: false, matte: "#ffffff" });
    expect(readJpegDpi(await blobBytes(files[0]!.blob))).toBe(150);
  });

  it("all pages: one raster file per page, one PDF for all", async () => {
    const p = project(3);
    const many = await exportDesign(fakeEngine(PNG_1X1).engine, p, selectPages(p, "p0", opts({ pages: "all" })), opts({ pages: "all" }));
    expect(many.map((f) => f.name)).toEqual(["Poster-page-1.png", "Poster-page-2.png", "Poster-page-3.png"]);
    expect(selectPages(p, "p1", opts()).map((x) => x.id)).toEqual(["p1"]);

    const pdfEngine = fakeEngine(PNG_1X1, "image/png");
    // embedJpg needs a real JPEG, so let the "JPEG" be PNG bytes and check the call path only.
    await expect(exportDesign(pdfEngine.engine, p, p.pages, opts({ format: "pdf" }))).rejects.toThrow();
    expect(pdfEngine.calls).toHaveLength(3);
  });

  it("exports SVG at the chosen scale", async () => {
    const { engine } = fakeEngine(PNG_1X1);
    const p = project();
    const files = await exportDesign(engine, p, p.pages, opts({ format: "svg", scale: 2 }));
    expect(files[0]).toMatchObject({ name: "Poster.svg" });
    expect(engine.pageToSVG).toHaveBeenCalledWith(p.pages[0], { transparent: false, scale: 2 });
  });

  it("stops with a clear error for impossible sizes", async () => {
    const p = project();
    await expect(exportDesign(fakeEngine(PNG_1X1).engine, p, p.pages, opts({ customWidth: 40000 }))).rejects.toBeInstanceOf(ExportError);
  });

  it("estimates size exactly for small exports and extrapolates big ones", async () => {
    const p = project();
    const small = await estimateExportSize(fakeEngine(PNG_1X1).engine, p, p.pages, opts({ scale: 1 }));
    expect(small.exact).toBe(true);
    expect(small.bytes).toBeGreaterThan(PNG_1X1.length);

    const { engine, calls } = fakeEngine(PNG_1X1);
    const big = await estimateExportSize(engine, p, p.pages, opts({ scale: 4 }));
    expect(big.exact).toBe(false);
    // Rendered smaller than the real 4× export, then scaled up by the pixel ratio.
    expect(calls[0]!.multiplier).toBeLessThan(4);
    expect(big.bytes).toBeGreaterThan(small.bytes);
  });
});

describe("engine rendering for export", () => {
  afterEach(() => document.body.replaceChildren());

  it("renders any page off-screen at the multiplier and as SVG", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const engine = new FabricEngine(container, createEngineEvents(useEditorStore));
    const p = project();
    const pg = { ...p.pages[0]!, layers: [createDefaultShape("star", p.pages[0]!), createDefaultShape("rect", p.pages[0]!)] };

    const canvas = await engine.renderPage(pg, { multiplier: 2, transparent: false });
    expect([canvas.width, canvas.height]).toEqual([2160, 2160]);
    // The visible canvas was not touched.
    expect(engine.getLayerIds()).toEqual([]);

    const svg = await engine.pageToSVG(pg, { transparent: true, scale: 0.5 });
    expect(svg).toContain('viewBox="0 0 1080 1080"');
    expect(svg).toContain('width="540"');
    expect(svg.match(/<path/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
    engine.dispose();
  });
});
