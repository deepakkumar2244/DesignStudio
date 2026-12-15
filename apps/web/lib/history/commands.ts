/**
 * Design commands. The project is immutable, so a command can hold the document
 * before and after the change; unchanged parts are shared, which keeps 100 steps cheap.
 */
import type { Layer, Project } from "@/lib/schema/project";
import type { Command } from "./History";

/** The part of editor state that undo/redo restores. */
export interface DocumentSnapshot {
  project: Project;
  activePageId: string | null;
  selectedLayerIds: string[];
}

export interface DocumentTarget {
  restore(snapshot: DocumentSnapshot): void;
}

export class SnapshotCommand implements Command<DocumentTarget> {
  constructor(
    readonly label: string,
    readonly before: DocumentSnapshot,
    readonly after: DocumentSnapshot,
    readonly mergeKey?: string,
  ) {}

  do(target: DocumentTarget): void {
    target.restore(this.after);
  }

  undo(target: DocumentTarget): void {
    target.restore(this.before);
  }

  merge(next: Command<DocumentTarget>): Command<DocumentTarget> | null {
    if (!(next instanceof SnapshotCommand)) return null;
    return new SnapshotCommand(next.label, this.before, next.after, next.mergeKey);
  }
}

/** Names a canvas transform for the history ("Undo Move", "Undo Resize"…). */
export function transformLabel(before: readonly Layer[], after: readonly Layer[]): string {
  const byId = new Map(before.map((l) => [l.id, l]));
  let resized = false;
  let rotated = false;
  for (const next of after) {
    const prev = byId.get(next.id);
    if (!prev) continue;
    if (prev.width !== next.width || prev.height !== next.height) resized = true;
    if (prev.rotation !== next.rotation) rotated = true;
  }
  if (resized) return "Resize";
  if (rotated) return "Rotate";
  return "Move";
}
