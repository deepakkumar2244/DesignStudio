// Copies the onnxruntime-web WASM runtime into public/ort/ so the browser loads it from our own
// server (no CDN). Runs before `dev` and `build`. Output is gitignored.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// The package has no "./package.json" export; resolve a dist file that is exported instead.
const dist = dirname(require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm"));
const out = join(here, "..", "public", "ort");
mkdirSync(out, { recursive: true });

let copied = 0;
for (const name of readdirSync(dist)) {
  if (!/^ort-wasm-simd-threaded(\.(jsep|asyncify))?\.(mjs|wasm)$/.test(name)) continue;
  const src = join(dist, name);
  const dest = join(out, name);
  if (existsSync(dest) && statSync(dest).size === statSync(src).size) continue;
  copyFileSync(src, dest);
  copied += 1;
}
console.log(`onnxruntime-web runtime: ${copied} file(s) copied to public/ort`);
