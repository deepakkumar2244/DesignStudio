import type { FilterParams } from "./colorMath";
import type { CubeLut } from "./cube";

export interface FilterRequest {
  id: number;
  bitmap: ImageBitmap;
  params: FilterParams;
  /** Largest output side in pixels. */
  maxSize: number;
  /** Parsed .cube file for `params.lut`, when the layer uses one. */
  cube: CubeLut | null;
}

export type FilterResponse =
  | { id: number; bitmap: ImageBitmap; backend: "webgl" | "cpu"; error?: undefined }
  | { id: number; error: string; bitmap?: undefined };
