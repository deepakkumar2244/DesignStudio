/** Deep equality for JSON-like values, with a tolerance for numbers (float noise from matrix math). */
export function nearlyEqual(a: unknown, b: unknown, epsilon = 1e-6): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= epsilon;
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => nearlyEqual(item, b[i], epsilon));
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
    for (const key of keys) {
      if (!nearlyEqual(ra[key], rb[key], epsilon)) return false;
    }
    return true;
  }
  return false;
}

/** Same ids regardless of order. */
export function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}
