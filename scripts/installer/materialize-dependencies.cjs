// Materialize the already-locked production dependency graph with real files.
// This does not install or update packages and does not require Windows symlink privilege.
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const [source, target] = process.argv.slice(2).map((value) => path.resolve(value));
if (!source || !target) throw new Error("Usage: node materialize-dependencies.cjs <web-root> <staged-web>");
const webManifest = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
const modules = path.join(target, "node_modules");
const registry = new Map();
const pending = [];
const optionalSkip = new Set(["canvas", "jsdom", "bufferutil", "utf-8-validate"]);
const readManifest = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));

function sourcePackage(owner, name) {
  const lookup = createRequire(path.join(owner, "package.json")).resolve.paths(name) || [];
  for (const parent of lookup) {
    const candidate = path.join(parent, name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return fs.realpathSync(candidate);
  }
  return null;
}

function stage(owner, destOwner, name, optional) {
  if (optional && optionalSkip.has(name)) return;
  const from = sourcePackage(owner, name);
  if (!from) {
    if (optional) return;
    throw new Error("Locked package missing: " + name + " requested by " + owner);
  }
  const lookup = (createRequire(path.join(destOwner, "package.json")).resolve.paths(name) || [])
    .filter((candidate) => candidate === modules || candidate.startsWith(modules + path.sep));
  for (const parent of lookup) {
    const candidate = path.join(parent, name);
    if (!registry.has(candidate)) continue;
    if (registry.get(candidate) === from) return;
    break; // a different version shadows any remaining ancestor
  }
  const rootDest = path.join(modules, name);
  const into = registry.has(rootDest) ? path.join(destOwner, "node_modules", name) : rootDest;
  if (registry.get(into) === from) return;
  if (registry.has(into)) throw new Error("Conflicting package " + name + " under " + destOwner);
  registry.set(into, from);
  fs.mkdirSync(path.dirname(into), { recursive: true });
  fs.cpSync(from, into, {
    recursive: true,
    dereference: true,
    filter: (item) => !["node_modules", ".git"].includes(path.basename(item))
  });
  pending.push({ from, into, manifest: readManifest(from) });
}

for (const name of Object.keys(webManifest.dependencies || {})) stage(source, target, name, false);
while (pending.length > 0) {
  const { from, into, manifest } = pending.shift();
  const opt = manifest.optionalDependencies || {};
  for (const name of Object.keys(manifest.dependencies || {})) {
    if (!(name in opt)) stage(from, into, name, false);
  }
  for (const name of Object.keys(opt)) stage(from, into, name, true);
  for (const name of Object.keys(manifest.peerDependencies || {})) {
    // Not every optional peer is used during runtime, but include those already present.
    stage(from, into, name, true);
  }
}
const notices = path.join(path.dirname(target), "licenses", "JavaScript");
fs.mkdirSync(notices, { recursive: true });
for (const from of new Set(registry.values())) {
  const pkg = readManifest(from);
  const name = (pkg.name || path.basename(from)).replace(/[\\/:]/g, "_");
  const out = path.join(notices, name + "@" + (pkg.version || "unknown"));
  const licenseFiles = fs.readdirSync(from, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^(license|licence|notice|copying)([.-]|$)/i.test(entry.name));
  if (licenseFiles.length) fs.mkdirSync(out, { recursive: true });
  for (const item of licenseFiles) fs.copyFileSync(path.join(from, item.name), path.join(out, item.name));
}
console.log("Copied " + registry.size + " physical JavaScript package folders.");

