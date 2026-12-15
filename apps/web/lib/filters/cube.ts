/**
 * Adobe/Resolve `.cube` 3D LUT files: parsing and trilinear sampling.
 * Format: optional TITLE, LUT_3D_SIZE N, DOMAIN_MIN/MAX, then N³ lines "r g b" with red changing fastest.
 */
import { clamp01, type RGB } from "./tone";

export interface CubeLut {
  title: string;
  size: number;
  /** N³ × 3 values, red fastest, then green, then blue. */
  data: Float32Array;
  domainMin: RGB;
  domainMax: RGB;
}

export const MAX_CUBE_FILE_BYTES = 10 * 1024 * 1024;
const MAX_CUBE_SIZE = 128;

function triple(parts: string[], line: number): RGB {
  const values = parts.map(Number);
  if (values.length !== 3 || values.some((v) => !Number.isFinite(v))) {
    throw new Error(`Line ${line}: expected three numbers`);
  }
  return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0];
}

export function parseCube(text: string): CubeLut {
  let title = "";
  let size = 0;
  let domainMin: RGB = [0, 0, 0];
  let domainMax: RGB = [1, 1, 1];
  let data: Float32Array | null = null;
  let count = 0;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    const keyword = parts[0]?.toUpperCase() ?? "";
    if (keyword === "TITLE") {
      title = line.slice(5).trim().replace(/^"|"$/g, "");
    } else if (keyword === "LUT_3D_SIZE") {
      size = Number(parts[1]);
      if (!Number.isInteger(size) || size < 2 || size > MAX_CUBE_SIZE) throw new Error(`Unsupported LUT size: ${parts[1] ?? ""}`);
      data = new Float32Array(size * size * size * 3);
    } else if (keyword === "LUT_1D_SIZE") {
      throw new Error("1D LUTs are not supported. Please use a 3D .cube file.");
    } else if (keyword === "DOMAIN_MIN") {
      domainMin = triple(parts.slice(1), i + 1);
    } else if (keyword === "DOMAIN_MAX") {
      domainMax = triple(parts.slice(1), i + 1);
    } else if (/^[A-Z_]+$/.test(keyword)) {
      // Unknown keyword (e.g. LUT_3D_INPUT_RANGE in some tools): ignore it.
      if (keyword === "LUT_3D_INPUT_RANGE") {
        const min = Number(parts[1]);
        const max = Number(parts[2]);
        if (Number.isFinite(min) && Number.isFinite(max)) {
          domainMin = [min, min, min];
          domainMax = [max, max, max];
        }
      }
    } else {
      if (!data) throw new Error("LUT_3D_SIZE must come before the colour values");
      if (count >= size ** 3) throw new Error("The file has more colour values than LUT_3D_SIZE allows");
      const [r, g, b] = triple(parts, i + 1);
      data[count * 3] = r;
      data[count * 3 + 1] = g;
      data[count * 3 + 2] = b;
      count++;
    }
  }
  if (!data) throw new Error("Not a 3D .cube file (LUT_3D_SIZE is missing)");
  if (count !== size ** 3) throw new Error(`Expected ${size ** 3} colour values, found ${count}`);
  if (domainMin.some((v, i) => v >= (domainMax[i] ?? 1))) throw new Error("DOMAIN_MIN must be below DOMAIN_MAX");
  return { title, size, data, domainMin, domainMax };
}

/** Looks up a colour with trilinear interpolation. */
export function sampleCube(lut: CubeLut, c: RGB): RGB {
  const n = lut.size - 1;
  const pos = c.map((v, i) => clamp01((v - (lut.domainMin[i] ?? 0)) / ((lut.domainMax[i] ?? 1) - (lut.domainMin[i] ?? 0))) * n);
  const [fr, fg, fb] = [pos[0] ?? 0, pos[1] ?? 0, pos[2] ?? 0];
  const r0 = Math.min(Math.floor(fr), n - 1);
  const g0 = Math.min(Math.floor(fg), n - 1);
  const b0 = Math.min(Math.floor(fb), n - 1);
  const tr = fr - r0;
  const tg = fg - g0;
  const tb = fb - b0;
  const size = lut.size;
  const at = (r: number, g: number, b: number, ch: number) => lut.data[((b * size + g) * size + r) * 3 + ch] ?? 0;
  const out: RGB = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c00 = at(r0, g0, b0, ch) * (1 - tr) + at(r0 + 1, g0, b0, ch) * tr;
    const c10 = at(r0, g0 + 1, b0, ch) * (1 - tr) + at(r0 + 1, g0 + 1, b0, ch) * tr;
    const c01 = at(r0, g0, b0 + 1, ch) * (1 - tr) + at(r0 + 1, g0, b0 + 1, ch) * tr;
    const c11 = at(r0, g0 + 1, b0 + 1, ch) * (1 - tr) + at(r0 + 1, g0 + 1, b0 + 1, ch) * tr;
    const c0 = c00 * (1 - tg) + c10 * tg;
    const c1 = c01 * (1 - tg) + c11 * tg;
    out[ch] = clamp01(c0 * (1 - tb) + c1 * tb);
  }
  return out;
}
