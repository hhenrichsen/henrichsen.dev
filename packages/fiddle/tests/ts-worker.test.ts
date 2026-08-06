// Unit tests for ts-worker.ts's pure request-handling logic — importable
// directly (handleWorkerMessage only wires itself to `self` when a worker
// global actually exists) so these don't need a real Worker/fetch
// environment.
import { describe, it, expect } from "vitest";
import type ts from "typescript";
import { filterCompletionEntries, mapCodeAction, normalizeSource } from "../src/ts-worker";

function entry(overrides: Partial<ts.CompletionEntry>): ts.CompletionEntry {
  return {
    name: "Circle",
    kind: "class" as ts.ScriptElementKind,
    kindModifiers: "",
    sortText: "1",
    ...overrides,
  } as ts.CompletionEntry;
}

describe("filterCompletionEntries", () => {
  it("in module-specifier context, keeps only allowlisted specifier text", () => {
    const entries = [
      entry({ name: "@canvas-commons/2d" }),
      entry({ name: "@codemirror/language" }),
      entry({ name: "roughjs" }),
      entry({ name: "@motion-canvas/core" }),
    ];
    const kept = filterCompletionEntries(entries, true).map((e) => e.name);
    expect(kept).toEqual(["@canvas-commons/2d", "@motion-canvas/core"]);
  });

  it("outside module-specifier context, drops entries whose source isn't allowlisted", () => {
    const entries = [
      entry({ name: "Circle", source: "@canvas-commons/2d", hasAction: true }),
      entry({ name: "HighlightStyle", source: "@codemirror/language", hasAction: true }),
      entry({ name: "localVar" }), // no source: a plain in-scope completion, always kept
    ];
    const kept = filterCompletionEntries(entries, false).map((e) => e.name);
    expect(kept).toEqual(["Circle", "localVar"]);
  });
});

describe("normalizeSource", () => {
  it("strips surrounding quotes", () => {
    expect(normalizeSource('"@canvas-commons/2d"')).toBe("@canvas-commons/2d");
    expect(normalizeSource("'@canvas-commons/2d'")).toBe("@canvas-commons/2d");
  });

  it("passes through an already-bare specifier", () => {
    expect(normalizeSource("@canvas-commons/2d")).toBe("@canvas-commons/2d");
  });
});

function codeAction(changes: { fileName: string; isNewFile?: boolean }[]): ts.CodeAction {
  return {
    description: "Add import",
    changes: changes.map((c) => ({
      fileName: c.fileName,
      isNewFile: c.isNewFile ?? false,
      textChanges: [{ span: { start: 0, length: 0 }, newText: "x" }],
    })),
  } as ts.CodeAction;
}

const ACTIVE_FILE = "/fiddles/a/index.tsx";

describe("mapCodeAction", () => {
  it("maps a same-file-only action through", () => {
    const action = codeAction([{ fileName: ACTIVE_FILE }]);
    const mapped = mapCodeAction(action, ACTIVE_FILE);
    expect(mapped).not.toBeNull();
    expect(mapped?.changes).toHaveLength(1);
    expect(mapped?.changes[0]?.fileName).toBe(ACTIVE_FILE);
  });

  it("rejects the ENTIRE action when any change creates a new file", () => {
    const action = codeAction([{ fileName: ACTIVE_FILE }, { fileName: "/new-file.ts", isNewFile: true }]);
    expect(mapCodeAction(action, ACTIVE_FILE)).toBeNull();
  });

  // Item 6: previously only `isNewFile` was rejected — a change targeting a
  // real, different, EXISTING file (e.g. a barrel re-export TS also wants
  // to touch) fell through unchecked, and the CM bridge would silently
  // apply only the active-file portion while dropping the rest.
  it("rejects the ENTIRE action when any change targets a different EXISTING file", () => {
    const action = codeAction([{ fileName: ACTIVE_FILE }, { fileName: "/fiddles/other/index.tsx" }]);
    expect(mapCodeAction(action, ACTIVE_FILE)).toBeNull();
  });

  it("rejects an action whose only change targets a different file", () => {
    const action = codeAction([{ fileName: "/fiddles/other/index.tsx" }]);
    expect(mapCodeAction(action, ACTIVE_FILE)).toBeNull();
  });
});
