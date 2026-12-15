/**
 * Temporary persistence until cloud save (Phase 2): the current design is kept in
 * localStorage as validated project JSON; image originals live in IndexedDB (lib/assets).
 */
import { getAsset, objectUrlFor } from "@/lib/assets/assetStore";
import { projectSchema, safeParseProject, type Layer, type Project } from "@/lib/schema/project";

export const DRAFT_KEY = "designstudio:draft";

export class SaveError extends Error {}

/** Validates and writes the project. Throws SaveError when storage is full or unavailable. */
export function saveProjectLocal(project: Project, storage: Storage = window.localStorage): void {
  const valid = projectSchema.parse(project);
  try {
    storage.setItem(DRAFT_KEY, JSON.stringify(valid));
  } catch {
    throw new SaveError("Browser storage is full or blocked, so the design could not be saved.");
  }
}

/** The saved draft, or null if there is none or it is not a valid project. */
export function loadProjectLocal(storage: Storage = window.localStorage): Project | null {
  const raw = storage.getItem(DRAFT_KEY);
  if (!raw) return null;
  try {
    const result = safeParseProject(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export function clearProjectLocal(storage: Storage = window.localStorage): void {
  storage.removeItem(DRAFT_KEY);
}

/**
 * `blob:` URLs die with the page, so after a reload image layers point at nothing.
 * Re-create them from the originals stored in IndexedDB (layers whose asset is gone keep
 * their old src and show a grey placeholder).
 */
export async function rehydrateAssets(project: Project, lookup = getAsset): Promise<Project> {
  const fix = async (layer: Layer): Promise<Layer> => {
    if (layer.type === "group") {
      return { ...layer, props: { children: await Promise.all(layer.props.children.map(fix)) } };
    }
    if (layer.type !== "image" || !layer.props.src.startsWith("blob:")) return layer;
    const blob = await lookup(layer.props.assetId);
    return blob ? { ...layer, props: { ...layer.props, src: objectUrlFor(layer.props.assetId, blob) } } : layer;
  };
  const pages = await Promise.all(project.pages.map(async (p) => ({ ...p, layers: await Promise.all(p.layers.map(fix)) })));
  return { ...project, pages };
}
