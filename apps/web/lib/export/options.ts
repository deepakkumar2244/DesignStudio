/** Export options (spec section 6) and the pure math behind them. */

export type ExportFormat = "png" | "jpg" | "webp" | "svg" | "pdf";
export type ExportDpi = 72 | 150 | 300;
export type PageSelection = "current" | "all";

export interface ExportOptions {
  format: ExportFormat;
  /** 10–100 (JPG, WebP, PDF). */
  quality: number;
  /** Multiplier of the page size (0.5–4), used when `customWidth` is null. */
  scale: number;
  /** Exact output width in px (height follows the page's aspect ratio). */
  customWidth: number | null;
  dpi: ExportDpi;
  transparent: boolean;
  pages: PageSelection;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: "png",
  quality: 90,
  scale: 1,
  customWidth: null,
  dpi: 72,
  transparent: false,
  pages: "current",
};

export const SCALE_PRESETS = [0.5, 1, 2, 3, 4] as const;
export const DPI_OPTIONS: readonly ExportDpi[] = [72, 150, 300];
export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
/** Browser canvas limits (Chrome/Firefox allow more; this keeps exports reliable). */
export const MAX_SIDE = 16384;
export const MAX_PIXELS = 50_000_000;

export const FORMAT_LABELS: Record<ExportFormat, string> = {
  png: "PNG",
  jpg: "JPG",
  webp: "WebP",
  svg: "SVG",
  pdf: "PDF",
};

export const supportsQuality = (f: ExportFormat) => f === "jpg" || f === "webp" || f === "pdf";
export const supportsTransparency = (f: ExportFormat) => f === "png" || f === "webp" || f === "svg";
/** DPI is written into the file (PNG pHYs, JPEG JFIF) or sets the PDF page size. */
export const supportsDpi = (f: ExportFormat) => f === "png" || f === "jpg" || f === "pdf";
export const isRaster = (f: ExportFormat) => f === "png" || f === "jpg" || f === "webp";

export function mimeType(format: ExportFormat): string {
  return { png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf" }[format];
}

/** Encoder quality 0.1–1 for canvas.toBlob. */
export function encoderQuality(quality: number): number {
  return Math.min(100, Math.max(10, Math.round(quality))) / 100;
}

export interface OutputSize {
  width: number;
  height: number;
  /** Factor applied to the page size. */
  multiplier: number;
}

export function outputSize(page: { width: number; height: number }, options: Pick<ExportOptions, "scale" | "customWidth">): OutputSize {
  const multiplier =
    options.customWidth && options.customWidth > 0
      ? options.customWidth / page.width
      : Math.min(MAX_SCALE, Math.max(MIN_SCALE, options.scale));
  return {
    width: Math.max(1, Math.round(page.width * multiplier)),
    height: Math.max(1, Math.round(page.height * multiplier)),
    multiplier,
  };
}

/** Returns a user-facing problem with the options, or null if they can be exported. */
export function validateExport(page: { width: number; height: number }, options: ExportOptions): string | null {
  const { width, height } = outputSize(page, options);
  if (options.customWidth !== null && (!Number.isFinite(options.customWidth) || options.customWidth < 1)) {
    return "Enter a width of at least 1 px.";
  }
  if (options.format !== "svg" && (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS)) {
    return `That is ${width} × ${height} px, more than browsers can export. Choose a smaller size.`;
  }
  return null;
}

/** Physical print size in inches at the chosen DPI. */
export function printInches(size: { width: number; height: number }, dpi: number): { width: number; height: number } {
  return { width: size.width / dpi, height: size.height / dpi };
}

export function exportFileName(projectName: string, format: ExportFormat, pageIndex = 0, pageCount = 1): string {
  const base =
    projectName
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "")
      .replace(/\s+/g, "-")
      .slice(0, 80) || "design";
  const suffix = pageCount > 1 ? `-page-${pageIndex + 1}` : "";
  return `${base}${suffix}.${format}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
