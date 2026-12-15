/** Client-side export: renders pages through the CanvasEngine and encodes them. */
import type { CanvasEngine } from "@/lib/engine/CanvasEngine";
import type { Page, Project } from "@/lib/schema/project";
import { setJpegDpi, setPngDpi } from "./dpi";
import {
  encoderQuality,
  exportFileName,
  isRaster,
  mimeType,
  outputSize,
  supportsTransparency,
  validateExport,
  type ExportOptions,
} from "./options";
import type { PdfPageImage } from "./pdf";

export interface ExportFile {
  name: string;
  blob: Blob;
}

export class ExportError extends Error {}

export function selectPages(project: Project, activePageId: string | null, options: ExportOptions): Page[] {
  if (options.pages === "all") return project.pages;
  const page = project.pages.find((p) => p.id === activePageId) ?? project.pages[0];
  return page ? [page] : [];
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new ExportError("The browser could not encode the image."))), type, quality);
  });
}

export async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  // Older environments (and jsdom) only have FileReader.
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsArrayBuffer(blob);
  });
}

function toBlob(bytes: Uint8Array, type: string): Blob {
  // Copy into a plain ArrayBuffer (Blob does not accept SharedArrayBuffer-backed views).
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Blob([copy.buffer], { type });
}

/** Renders and encodes one page as PNG, JPG or WebP (with DPI metadata where supported). */
async function exportRaster(engine: CanvasEngine, page: Page, options: ExportOptions): Promise<Blob> {
  const { multiplier } = outputSize(page, options);
  const transparent = options.transparent && supportsTransparency(options.format);
  const canvas = await engine.renderPage(page, {
    multiplier,
    transparent,
    matte: options.format === "jpg" ? "#ffffff" : undefined,
  });
  const type = mimeType(options.format);
  const blob = await canvasToBlob(canvas, type, options.format === "png" ? undefined : encoderQuality(options.quality));
  if (blob.type !== type) throw new ExportError(`This browser cannot create ${options.format.toUpperCase()} files. Try PNG or JPG.`);
  if (options.format === "png") return toBlob(setPngDpi(await blobBytes(blob), options.dpi), type);
  if (options.format === "jpg") return toBlob(setJpegDpi(await blobBytes(blob), options.dpi), type);
  return blob;
}

/**
 * Exports the selected pages. Raster formats give one file per page; PDF gives one file
 * with all pages; SVG gives one file per page.
 */
export async function exportDesign(
  engine: CanvasEngine,
  project: Project,
  pages: readonly Page[],
  options: ExportOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<ExportFile[]> {
  for (const page of pages) {
    const problem = validateExport(page, options);
    if (problem) throw new ExportError(problem);
  }
  const files: ExportFile[] = [];
  const total = pages.length;

  if (options.format === "pdf") {
    const images: PdfPageImage[] = [];
    for (const [i, page] of pages.entries()) {
      const { multiplier, width, height } = outputSize(page, options);
      const canvas = await engine.renderPage(page, { multiplier, transparent: false, matte: "#ffffff" });
      const blob = await canvasToBlob(canvas, "image/jpeg", encoderQuality(options.quality));
      images.push({ bytes: await blobBytes(blob), kind: "jpg", width, height });
      onProgress?.(i + 1, total);
    }
    // pdf-lib is large: load it only when a PDF is exported.
    const { buildPdf } = await import("./pdf");
    const bytes = await buildPdf(images, options.dpi, project.name);
    files.push({ name: exportFileName(project.name, "pdf"), blob: toBlob(bytes, "application/pdf") });
    return files;
  }

  for (const [i, page] of pages.entries()) {
    let blob: Blob;
    if (options.format === "svg") {
      const svg = await engine.pageToSVG(page, { transparent: options.transparent, scale: outputSize(page, options).multiplier });
      blob = new Blob([svg], { type: "image/svg+xml" });
    } else {
      blob = await exportRaster(engine, page, options);
    }
    files.push({ name: exportFileName(project.name, options.format, i, total), blob });
    onProgress?.(i + 1, total);
  }
  return files;
}

export interface SizeEstimate {
  bytes: number;
  /** False when extrapolated from a smaller render. */
  exact: boolean;
}

/** Renders up to this many pixels to measure; larger exports are extrapolated. */
const ESTIMATE_MAX_PIXELS = 6_000_000;

/** Estimated total download size, measured by actually encoding (a scaled copy of) the first page. */
export async function estimateExportSize(
  engine: CanvasEngine,
  project: Project,
  pages: readonly Page[],
  options: ExportOptions,
): Promise<SizeEstimate> {
  const [first] = pages;
  if (!first) return { bytes: 0, exact: true };
  const size = outputSize(first, options);
  const pixels = size.width * size.height;
  const sampled = (isRaster(options.format) || options.format === "pdf") && pixels > ESTIMATE_MAX_PIXELS;
  const sampleOptions: ExportOptions = sampled
    ? { ...options, customWidth: Math.round(size.width * Math.sqrt(ESTIMATE_MAX_PIXELS / pixels)) }
    : options;
  const files = await exportDesign(engine, project, [first], sampleOptions);
  const one = files.reduce((n, f) => n + f.blob.size, 0);
  const sampleSize = outputSize(first, sampleOptions);
  const ratio = sampled ? pixels / (sampleSize.width * sampleSize.height) : 1;
  return { bytes: Math.round(one * ratio * pages.length), exact: !sampled && pages.length === 1 };
}

/** Starts browser downloads for the exported files. */
export function downloadFiles(files: readonly ExportFile[]): void {
  files.forEach((file, i) => {
    // Small gaps so browsers do not block multiple downloads.
    setTimeout(() => {
      const url = URL.createObjectURL(file.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, i * 250);
  });
}
