/**
 * The model registry (ai/models.registry.json at the repo root), validated with zod.
 * Same file the Python service and scripts/download_models.py use.
 */
import { z } from "zod";
import rawRegistry from "../../../../ai/models.registry.json";

const targetSchema = z.enum(["web", "server"]);
export type ModelTarget = z.infer<typeof targetSchema>;

const fileSchema = z.object({
  path: z
    .string()
    .min(1)
    .refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "path must stay inside the models folder"),
  url: z.string().startsWith("https://"),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().positive(),
  targets: z.array(targetSchema).min(1).optional(),
});

const modelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  tasks: z.array(z.string()),
  features: z.array(z.string()).default([]),
  tier: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  runtime: z.enum(["onnx", "opencv-dnn", "mediapipe-web", "torch", "data", "wasm-lib", "openvino", "gguf"]),
  targets: z.array(targetSchema).min(1),
  license: z.string().min(1),
  licenseStatus: z.enum(["verified", "check"]),
  licenseUrl: z.string().url(),
  homepage: z.string().url(),
  files: z.array(fileSchema).min(1),
  notes: z.string().default(""),
});

const registrySchema = z.object({
  version: z.number().int(),
  allowedLicenses: z.array(z.string()),
  bannedModels: z.array(z.object({ pattern: z.string(), reason: z.string() })),
  models: z.array(modelSchema),
});

export type ModelFile = z.infer<typeof fileSchema>;
export type ModelEntry = z.infer<typeof modelSchema>;
export type ModelRegistry = z.infer<typeof registrySchema>;

export function parseRegistry(input: unknown): ModelRegistry {
  return registrySchema.parse(input);
}

export const registry: ModelRegistry = parseRegistry(rawRegistry);

/** Files of `model` that `target` needs (a file without its own targets inherits the model's). */
export function filesFor(model: ModelEntry, target: ModelTarget): ModelFile[] {
  return model.files.filter((f) => (f.targets ?? model.targets).includes(target));
}

export function webSize(model: ModelEntry): number {
  return filesFor(model, "web").reduce((sum, f) => sum + f.size, 0);
}

export function totalSize(model: ModelEntry): number {
  return model.files.reduce((sum, f) => sum + f.size, 0);
}

export function getModel(id: string, reg: ModelRegistry = registry): ModelEntry {
  const model = reg.models.find((m) => m.id === id);
  if (!model) throw new Error(`Unknown model id: ${id}`);
  return model;
}

/** Banned reason for a model id/name, or null. */
export function bannedReason(text: string, reg: ModelRegistry = registry): string | null {
  const low = text.toLowerCase();
  return reg.bannedModels.find((b) => low.includes(b.pattern.toLowerCase()))?.reason ?? null;
}

/** Where browser model files are served from (copied by scripts/download_models.py; a CDN in production). */
export const MODEL_BASE_URL = (process.env.NEXT_PUBLIC_MODEL_BASE_URL ?? "/models").replace(/\/$/, "");

export function modelFileUrl(file: ModelFile): string {
  return `${MODEL_BASE_URL}/${file.path}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(bytes >= 1e8 ? 0 : 1)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}
