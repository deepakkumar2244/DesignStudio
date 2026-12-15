/**
 * Local store for original uploaded files (images), keyed by asset id.
 * Uses IndexedDB so originals survive a reload; falls back to memory where IndexedDB is missing.
 * Originals are never modified (non-destructive editing).
 */
const DB_NAME = "designstudio-assets";
const STORE = "assets";

const memory = new Map<string, Blob>();
const objectUrls = new Map<string, string>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

export async function putAsset(id: string, blob: Blob): Promise<void> {
  memory.set(id, blob);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function getAsset(id: string): Promise<Blob | undefined> {
  const cached = memory.get(id);
  if (cached) return cached;
  const db = await openDb();
  if (!db) return undefined;
  const blob = await new Promise<Blob | undefined>((resolve) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
    request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined);
    request.onerror = () => resolve(undefined);
  });
  db.close();
  if (blob) memory.set(id, blob);
  return blob;
}

/** A stable object URL for an asset blob (created once per session). */
export function objectUrlFor(id: string, blob: Blob): string {
  const existing = objectUrls.get(id);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  objectUrls.set(id, url);
  return url;
}
