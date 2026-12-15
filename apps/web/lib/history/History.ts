/**
 * Undo/redo stack using the command pattern.
 * A command knows how to apply (`do`) and revert (`undo`) itself on a target.
 */
export interface Command<T> {
  /** Short, user-facing name, e.g. "Move" (shown as "Undo Move"). */
  readonly label: string;
  /** Commands with the same key, executed close together, are merged into one undo step (e.g. slider drags). */
  readonly mergeKey?: string;
  do(target: T): void;
  undo(target: T): void;
  /** Returns one command equivalent to `this` followed by `next`, or null if they cannot merge. */
  merge?(next: Command<T>): Command<T> | null;
}

export const DEFAULT_HISTORY_LIMIT = 100;
/** Max gap between two mergeable commands. */
export const MERGE_WINDOW_MS = 1000;

interface Entry<T> {
  command: Command<T>;
  time: number;
}

export class History<T> {
  private done: Entry<T>[] = [];
  private undone: Entry<T>[] = [];

  constructor(readonly limit = DEFAULT_HISTORY_LIMIT) {
    if (limit < 1) throw new Error("History limit must be at least 1");
  }

  /** Runs the command and records it. Clears the redo stack. */
  execute(command: Command<T>, target: T, now = Date.now()): void {
    command.do(target);
    this.undone = [];

    const top = this.done[this.done.length - 1];
    if (top && command.mergeKey && top.command.mergeKey === command.mergeKey && now - top.time <= MERGE_WINDOW_MS) {
      const merged = top.command.merge?.(command);
      if (merged) {
        this.done[this.done.length - 1] = { command: merged, time: now };
        return;
      }
    }

    this.done.push({ command, time: now });
    if (this.done.length > this.limit) this.done.splice(0, this.done.length - this.limit);
  }

  undo(target: T): Command<T> | null {
    const entry = this.done.pop();
    if (!entry) return null;
    entry.command.undo(target);
    this.undone.push(entry);
    return entry.command;
  }

  redo(target: T): Command<T> | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    entry.command.do(target);
    // A redone step must never merge with the next new command.
    this.done.push({ command: entry.command, time: 0 });
    return entry.command;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  get undoLabel(): string | null {
    return this.done[this.done.length - 1]?.command.label ?? null;
  }

  get redoLabel(): string | null {
    return this.undone[this.undone.length - 1]?.command.label ?? null;
  }

  get undoSize(): number {
    return this.done.length;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
  }
}
