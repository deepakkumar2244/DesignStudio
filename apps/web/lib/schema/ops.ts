/** Pure, immutable operations on pages. They return the same page object when nothing changes. */
import type { GroupLayer, Layer, Page } from "./project";

export function insertLayer(page: Page, layer: Layer, index = page.layers.length): Page {
  const layers = [...page.layers];
  layers.splice(Math.min(Math.max(index, 0), layers.length), 0, layer);
  return { ...page, layers };
}

export function removeLayers(page: Page, ids: readonly string[]): Page {
  const remove = new Set(ids);
  if (!page.layers.some((l) => remove.has(l.id))) return page;
  return { ...page, layers: page.layers.filter((l) => !remove.has(l.id)) };
}

/** Replaces top-level layers by id. */
export function replaceLayers(page: Page, replacements: readonly Layer[]): Page {
  const byId = new Map(replacements.map((l) => [l.id, l]));
  if (!page.layers.some((l) => byId.has(l.id) && byId.get(l.id) !== l)) return page;
  return { ...page, layers: page.layers.map((l) => byId.get(l.id) ?? l) };
}

/** Applies `update` to each listed top-level layer. */
export function updateLayers(page: Page, ids: readonly string[], update: (layer: Layer) => Layer): Page {
  const wanted = new Set(ids);
  let changed = false;
  const layers = page.layers.map((l) => {
    if (!wanted.has(l.id)) return l;
    const next = update(l);
    if (next !== l) changed = true;
    return next;
  });
  return changed ? { ...page, layers } : page;
}

/** Moves a layer to `index` in the stacking order (0 = bottom). */
export function moveLayerTo(page: Page, id: string, index: number): Page {
  const from = page.layers.findIndex((l) => l.id === id);
  const to = Math.min(Math.max(index, 0), page.layers.length - 1);
  if (from < 0 || from === to) return page;
  const layers = [...page.layers];
  const [layer] = layers.splice(from, 1);
  if (!layer) return page;
  layers.splice(to, 0, layer);
  return { ...page, layers };
}

export type ArrangeDirection = "forward" | "backward" | "front" | "back";

/** Changes the stacking order of the listed layers, keeping their relative order. */
export function arrangeLayers(page: Page, ids: readonly string[], direction: ArrangeDirection): Page {
  const wanted = new Set(ids);
  const layers = [...page.layers];
  const picked = layers.filter((l) => wanted.has(l.id));
  const others = layers.filter((l) => !wanted.has(l.id));
  let next: Layer[];
  if (direction === "front") next = [...others, ...picked];
  else if (direction === "back") next = [...picked, ...others];
  else {
    next = layers;
    const step = direction === "forward" ? 1 : -1;
    const order = direction === "forward" ? [...layers.keys()].reverse() : [...layers.keys()];
    for (const i of order) {
      const current = next[i];
      const neighbour = next[i + step];
      if (current && neighbour && wanted.has(current.id) && !wanted.has(neighbour.id)) {
        next[i] = neighbour;
        next[i + step] = current;
      }
    }
  }
  return next.every((l, i) => l === page.layers[i]) ? page : { ...page, layers: next };
}

/** Inserts each copy right above its original. */
export function insertCopies(page: Page, copies: readonly { afterId: string; layer: Layer }[]): Page {
  if (copies.length === 0) return page;
  const layers: Layer[] = [];
  for (const layer of page.layers) {
    layers.push(layer);
    for (const copy of copies) if (copy.afterId === layer.id) layers.push(copy.layer);
  }
  return { ...page, layers };
}

/** Replaces the listed layers with `group` (children in stacking order), placed where the top-most one was. */
export function groupLayers(page: Page, ids: readonly string[], group: GroupLayer): Page {
  const wanted = new Set(ids);
  const indices = page.layers.flatMap((l, i) => (wanted.has(l.id) ? [i] : []));
  const top = indices[indices.length - 1];
  if (indices.length < 2 || top === undefined) return page;
  const layers = page.layers.filter((l) => !wanted.has(l.id));
  layers.splice(top - (indices.length - 1), 0, group);
  return { ...page, layers };
}

/** Replaces a group with its children at the same place in the stack. */
export function ungroupLayer(page: Page, id: string): Page {
  const index = page.layers.findIndex((l) => l.id === id);
  const group = page.layers[index];
  if (!group || group.type !== "group") return page;
  const layers = [...page.layers];
  layers.splice(index, 1, ...group.props.children);
  return { ...page, layers };
}
