import { create } from "zustand";
import type { ImageLayerSource } from "@/lib/schema/factories";

/** Images uploaded in this session (UI state, not part of the design). */
interface UploadsState {
  items: ImageLayerSource[];
  add: (item: ImageLayerSource) => void;
}

export const useUploadsStore = create<UploadsState>()((set) => ({
  items: [],
  add: (item) => set((s) => ({ items: [item, ...s.items.filter((i) => i.assetId !== item.assetId)] })),
}));
