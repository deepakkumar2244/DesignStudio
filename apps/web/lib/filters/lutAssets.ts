/**
 * Imported .cube LUT files. The original file is stored unchanged as an asset (IndexedDB),
 * and layers reference it by asset id from a `lut` adjustment.
 */
import { getAsset, putAsset } from "@/lib/assets/assetStore";
import { createId } from "@/lib/schema/project";
import { MAX_CUBE_FILE_BYTES, parseCube, type CubeLut } from "./cube";

const parsed = new Map<string, Promise<CubeLut | null>>();

/** Validates and stores a .cube file. Throws an Error with a user-facing message when the file is not usable. */
export async function importCubeFile(file: File): Promise<{ assetId: string; name: string }> {
  if (!/\.cube$/i.test(file.name)) throw new Error("Please choose a .cube LUT file.");
  if (file.size > MAX_CUBE_FILE_BYTES) throw new Error("This LUT file is larger than 10 MB.");
  const text = await file.text();
  const lut = parseCube(text);
  const assetId = `lut-${createId()}`;
  await putAsset(assetId, new Blob([text], { type: "text/plain" }));
  parsed.set(assetId, Promise.resolve(lut));
  const name = lut.title || file.name.replace(/\.cube$/i, "");
  return { assetId, name };
}

/** Parsed LUT for an asset id, or null when it is missing or invalid (the layer then renders without it). */
export function loadCube(assetId: string): Promise<CubeLut | null> {
  let entry = parsed.get(assetId);
  if (!entry) {
    entry = getAsset(assetId)
      .then(async (blob) => (blob ? parseCube(await blob.text()) : null))
      .catch(() => null);
    parsed.set(assetId, entry);
  }
  return entry;
}
