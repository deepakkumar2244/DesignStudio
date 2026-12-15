import { PDFDocument } from "pdf-lib";

export interface PdfPageImage {
  bytes: Uint8Array;
  kind: "png" | "jpg";
  /** Pixel size of the image. */
  width: number;
  height: number;
}

/**
 * One PDF page per image. Page size follows the DPI: a 1080 px image at 300 DPI
 * is 3.6 in (259.2 pt) wide, the same physical size as the PNG/JPG at that DPI.
 */
export async function buildPdf(pages: readonly PdfPageImage[], dpi: number, title: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator("DesignStudio");
  pdf.setProducer("DesignStudio (pdf-lib)");
  for (const page of pages) {
    const image = page.kind === "png" ? await pdf.embedPng(page.bytes) : await pdf.embedJpg(page.bytes);
    const w = (page.width / dpi) * 72;
    const h = (page.height / dpi) * 72;
    const p = pdf.addPage([w, h]);
    p.drawImage(image, { x: 0, y: 0, width: w, height: h });
  }
  return pdf.save();
}
