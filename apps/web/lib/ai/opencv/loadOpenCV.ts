/**
 * Loads OpenCV.js (the official WASM build, Apache-2.0) inside a module Web Worker.
 * The script comes from the browser model cache (registry id "opencv-js"), never from a CDN.
 */

/** The subset of the OpenCV.js API we use; the full module is untyped. */
export interface OpenCV {
  Mat: new (...args: unknown[]) => unknown;
  getBuildInformation: () => string;
  [name: string]: unknown;
}

interface ModuleLike {
  onRuntimeInitialized?: () => void;
  Mat?: unknown;
  then?: (resolve: (cv: unknown) => void) => void;
}

/**
 * Evaluates the UMD script and waits until the WASM runtime is ready.
 * Module workers cannot use importScripts, so the code is evaluated with `new Function` and the
 * UMD factory's global branch assigns `cv` on the object we pass as `this`.
 */
export async function evaluateOpenCV(source: string): Promise<OpenCV> {
  const holder: { cv?: unknown } = {};
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- trusted, sha256-verified OpenCV.js from our own model cache
  const factory = new Function("module", "exports", "define", "importScripts", `${source}\n;return this.cv;`) as (
    this: { cv?: unknown },
    ...args: undefined[]
  ) => unknown;
  const result = factory.call(holder, undefined, undefined, undefined, undefined) ?? holder.cv;
  return waitReady(result);
}

function waitReady(value: unknown): Promise<OpenCV> {
  const mod = value as ModuleLike | undefined;
  if (!mod) return Promise.reject(new Error("OpenCV.js did not load"));
  if (typeof mod.then === "function") {
    // Newer builds export a promise-like module. Strip `then` from the resolved value so awaiting it
    // does not recurse forever.
    return new Promise((resolve) => {
      mod.then?.((cv) => {
        const ready = cv as ModuleLike;
        delete ready.then;
        resolve(ready as unknown as OpenCV);
      });
    });
  }
  if (typeof mod.Mat === "function") return Promise.resolve(mod as unknown as OpenCV);
  return new Promise((resolve) => {
    mod.onRuntimeInitialized = () => resolve(mod as unknown as OpenCV);
  });
}
