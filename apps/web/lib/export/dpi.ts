/**
 * Writes the DPI into image files: PNG `pHYs` chunk and JPEG JFIF APP0 density.
 * Browsers' canvas encoders always write 72 DPI (or nothing), so we patch the bytes.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = (CRC_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function readU32(bytes: Uint8Array, offset: number): number {
  return (((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>> 0;
}

function writeU32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
}

export function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

/** Returns a copy of the PNG with a pHYs chunk for `dpi` (replacing any existing one). */
export function setPngDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (!isPng(bytes)) throw new Error("Not a PNG file");
  const ppm = Math.round(dpi / 0.0254);
  const phys = new Uint8Array(21);
  writeU32(phys, 0, 9);
  phys.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  writeU32(phys, 8, ppm);
  writeU32(phys, 12, ppm);
  phys[16] = 1; // unit: metre
  writeU32(phys, 17, crc32(phys.subarray(4, 17)));

  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let inserted = false;
  while (offset < bytes.length) {
    const length = readU32(bytes, offset);
    const type = chunkType(bytes, offset);
    const end = offset + 12 + length;
    if (type === "IDAT" && !inserted) {
      parts.push(phys);
      inserted = true;
    }
    if (type !== "pHYs") parts.push(bytes.subarray(offset, end));
    offset = end;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Reads the DPI from a PNG pHYs chunk (null if absent). */
export function readPngDpi(bytes: Uint8Array): number | null {
  let offset = 8;
  while (offset < bytes.length) {
    const length = readU32(bytes, offset);
    if (chunkType(bytes, offset) === "pHYs" && bytes[offset + 16] === 1) {
      return Math.round(readU32(bytes, offset + 8) * 0.0254);
    }
    offset += 12 + length;
  }
  return null;
}

/** Returns a copy of the JPEG with JFIF density set to `dpi` (adds an APP0 segment if missing). */
export function setJpegDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("Not a JPEG file");
  const d = Math.min(65535, Math.max(1, Math.round(dpi)));
  const isJfif = bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.subarray(6, 11)) === "JFIF\0";
  if (isJfif) {
    const out = bytes.slice();
    out[13] = 1; // units: dots per inch
    out[14] = d >> 8;
    out[15] = d & 0xff;
    out[16] = d >> 8;
    out[17] = d & 0xff;
    return out;
  }
  const app0 = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 0xff, d >> 8, d & 0xff, 0, 0]);
  const out = new Uint8Array(bytes.length + app0.length);
  out.set(bytes.subarray(0, 2), 0);
  out.set(app0, 2);
  out.set(bytes.subarray(2), 2 + app0.length);
  return out;
}

export function readJpegDpi(bytes: Uint8Array): number | null {
  const isJfif = bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.subarray(6, 11)) === "JFIF\0";
  if (!isJfif || bytes[13] !== 1) return null;
  return ((bytes[14] ?? 0) << 8) | (bytes[15] ?? 0);
}
