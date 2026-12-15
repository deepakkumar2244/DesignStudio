import { Bandage, Droplets, Flame, Stamp, Sun, Triangle, type LucideIcon } from "lucide-react";
import type { RetouchToolId } from "@/store/workspaceStore";

export interface RetouchTool {
  id: RetouchToolId;
  label: string;
  icon: LucideIcon;
  description: string;
  /** How to use it, shown in the dialog. */
  hint: string;
  defaultStrength: number;
  defaultHardness: number;
}

export const RETOUCH_TOOLS: readonly RetouchTool[] = [
  {
    id: "clone",
    label: "Clone",
    icon: Stamp,
    description: "Copy one part of the photo over another",
    hint: "Alt+click (or long-press) where to copy from, then paint.",
    defaultStrength: 1,
    defaultHardness: 0.6,
  },
  {
    id: "heal",
    label: "Heal",
    icon: Bandage,
    description: "Paint over spots and blemishes to remove them",
    hint: "Paint over a spot; it is healed from a matching area when you let go.",
    defaultStrength: 1,
    defaultHardness: 0.7,
  },
  {
    id: "dodge",
    label: "Dodge",
    icon: Sun,
    description: "Brighten areas by painting",
    hint: "Paint to brighten. Lower the strength for subtle changes.",
    defaultStrength: 0.4,
    defaultHardness: 0.2,
  },
  {
    id: "burn",
    label: "Burn",
    icon: Flame,
    description: "Darken areas by painting",
    hint: "Paint to darken and add depth.",
    defaultStrength: 0.4,
    defaultHardness: 0.2,
  },
  {
    id: "sponge",
    label: "Saturation",
    icon: Droplets,
    description: "Paint colours stronger or weaker",
    hint: "Paint to make colours richer, or switch to Less to mute them.",
    defaultStrength: 0.5,
    defaultHardness: 0.3,
  },
  {
    id: "sharpen",
    label: "Sharpen",
    icon: Triangle,
    description: "Paint crisper detail",
    hint: "Paint over eyes, hair or textures to bring out detail.",
    defaultStrength: 0.5,
    defaultHardness: 0.4,
  },
];

export function retouchTool(id: RetouchToolId): RetouchTool {
  return RETOUCH_TOOLS.find((t) => t.id === id) ?? (RETOUCH_TOOLS[0] as RetouchTool);
}
