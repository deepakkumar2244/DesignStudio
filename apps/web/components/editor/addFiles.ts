"use client";

import { ImageUploadError, isSvgFile, readImageFile } from "@/lib/assets/imageUpload";
import { createImageLayer } from "@/lib/schema/factories";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { useUploadsStore } from "@/store/uploadsStore";

const MAX_SVG_BYTES = 5 * 1024 * 1024;

export interface AddFilesResult {
  added: number;
  messages: string[];
}

/**
 * Adds dropped or picked files to the active page: images become image layers,
 * SVGs are imported as vector layers. `at` is a page point (drop position).
 */
export async function addFilesToPage(files: readonly File[], at?: { x: number; y: number }): Promise<AddFilesResult> {
  const result: AddFilesResult = { added: 0, messages: [] };
  for (const file of files) {
    const state = useEditorStore.getState();
    const page = selectActivePage(state);
    if (!page) break;
    try {
      if (isSvgFile(file)) {
        if (!state.engine) throw new ImageUploadError("The canvas is still loading.");
        if (file.size > MAX_SVG_BYTES) throw new ImageUploadError(`${file.name} is larger than 5 MB.`);
        const { layer, skipped } = await state.engine.importSVG(await file.text(), page);
        state.addLayer({ ...layer, name: file.name.replace(/\.svg$/i, "") || layer.name });
        if (skipped > 0) result.messages.push(`${file.name}: ${skipped} text or image element(s) were skipped.`);
      } else {
        const source = await readImageFile(file);
        useUploadsStore.getState().add(source);
        state.addLayer(createImageLayer(source, page, at));
      }
      result.added += 1;
    } catch (error) {
      result.messages.push(error instanceof ImageUploadError ? error.message : `${file.name} could not be added.`);
    }
  }
  return result;
}
