import { describe, expect, it } from "vitest";
import { History, MERGE_WINDOW_MS, type Command } from "./History";

/** Test target: a list of numbers. */
type Doc = { values: number[] };

function push(value: number, mergeKey?: string): Command<Doc> {
  const cmd: Command<Doc> = {
    label: `push ${value}`,
    mergeKey,
    do: (doc) => doc.values.push(value),
    undo: (doc) => {
      doc.values.pop();
    },
  };
  return cmd;
}

/** Sets doc.values[0]; merges into one step keeping the first "before" value. */
function setFirst(value: number, before: number, mergeKey = "slider"): Command<Doc> {
  return {
    label: "set",
    mergeKey,
    do: (doc) => {
      doc.values[0] = value;
    },
    undo: (doc) => {
      doc.values[0] = before;
    },
    merge: (next) => {
      const nextValue = (next as Command<Doc> & { value?: number }).value;
      return nextValue === undefined ? null : Object.assign(setFirst(nextValue, before, mergeKey), { value: nextValue });
    },
  };
}

const slider = (value: number, before: number) => Object.assign(setFirst(value, before), { value });

describe("History", () => {
  it("executes, undoes and redoes in order", () => {
    const doc: Doc = { values: [] };
    const h = new History<Doc>();
    h.execute(push(1), doc);
    h.execute(push(2), doc);
    expect(doc.values).toEqual([1, 2]);

    h.undo(doc);
    expect(doc.values).toEqual([1]);
    expect(h.canRedo).toBe(true);
    h.redo(doc);
    expect(doc.values).toEqual([1, 2]);

    h.undo(doc);
    h.undo(doc);
    expect(doc.values).toEqual([]);
    expect(h.canUndo).toBe(false);
    expect(h.undo(doc)).toBeNull();
  });

  it("clears the redo stack when a new command runs", () => {
    const doc: Doc = { values: [] };
    const h = new History<Doc>();
    h.execute(push(1), doc);
    h.undo(doc);
    h.execute(push(2), doc);
    expect(h.canRedo).toBe(false);
    expect(h.redo(doc)).toBeNull();
    expect(doc.values).toEqual([2]);
  });

  it("keeps at most 100 steps", () => {
    const doc: Doc = { values: [] };
    const h = new History<Doc>();
    for (let i = 0; i < 150; i++) h.execute(push(i), doc);
    expect(h.undoSize).toBe(100);
    while (h.canUndo) h.undo(doc);
    // The oldest 50 changes can no longer be undone.
    expect(doc.values).toEqual(Array.from({ length: 50 }, (_, i) => i));
  });

  it("reports labels of the next undo and redo", () => {
    const doc: Doc = { values: [] };
    const h = new History<Doc>();
    h.execute(push(7), doc);
    expect(h.undoLabel).toBe("push 7");
    h.undo(doc);
    expect(h.redoLabel).toBe("push 7");
    expect(h.undoLabel).toBeNull();
  });

  it("merges commands with the same key inside the time window", () => {
    const doc: Doc = { values: [0] };
    const h = new History<Doc>();
    h.execute(slider(1, 0), doc, 1000);
    h.execute(slider(2, 1), doc, 1100);
    h.execute(slider(3, 2), doc, 1200);
    expect(h.undoSize).toBe(1);
    h.undo(doc);
    expect(doc.values[0]).toBe(0);
    h.redo(doc);
    expect(doc.values[0]).toBe(3);
  });

  it("does not merge after the time window or across keys", () => {
    const doc: Doc = { values: [0] };
    const h = new History<Doc>();
    h.execute(slider(1, 0), doc, 1000);
    h.execute(slider(2, 1), doc, 1000 + MERGE_WINDOW_MS + 1);
    h.execute(push(9, "other"), doc, 1000 + MERGE_WINDOW_MS + 2);
    expect(h.undoSize).toBe(3);
  });

  it("clear() empties both stacks", () => {
    const doc: Doc = { values: [] };
    const h = new History<Doc>();
    h.execute(push(1), doc);
    h.execute(push(2), doc);
    h.undo(doc);
    h.clear();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });
});
