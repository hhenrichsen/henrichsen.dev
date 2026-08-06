// CM-source-level test for insideModuleSpecifier (acceptance example 5's
// routing decision) — exercised against a real CodeMirror EditorState /
// syntax tree, not the LanguageService. This is the one piece of
// ts-completion.ts that has real branching logic outside the worker RPC
// itself, and previously had no test below the full editor/e2e level.
import { describe, it, expect, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { CompletionContext } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { insideModuleSpecifier, tsCompletionSource } from "../src/ts-completion";
import type { TsClient } from "../src/ts-client";
import type { TsCompletionEntry } from "../src/ts-protocol";

function contextAt(doc: string, pos: number = doc.length): CompletionContext {
  const state = EditorState.create({ doc, extensions: [javascript({ jsx: true, typescript: true })] });
  return new CompletionContext(state, pos, true);
}

describe("insideModuleSpecifier", () => {
  it("is true with the cursor inside an import's string literal, empty specifier", () => {
    const doc = `import { Circle } from "`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(true);
  });

  it("is true with the cursor mid-specifier", () => {
    const doc = `import { Circle } from "@canvas-commons/`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(true);
  });

  it("is false with the cursor in the named-import list, not the specifier", () => {
    const doc = `import { Ci`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(false);
  });

  it("is false outside any import declaration entirely", () => {
    const doc = `const x = "@canvas-commons/`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(false);
  });

  it("is false on a completed import declaration with the cursor after it", () => {
    const doc = `import { Circle } from "@canvas-commons/2d";\nCi`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(false);
  });

  // Item 5: a dynamic `import("...")`'s string argument leaks the whole
  // closure's module names the same way an ImportDeclaration would if left
  // undetected — DynamicImport needs the same routing.
  it("is true inside a dynamic import()'s string argument", () => {
    const doc = `const x = import("@canvas-commons/`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(true);
  });

  it("is true inside `export * from \"...\"`", () => {
    const doc = `export * from "@canvas-commons/`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(true);
  });

  it("is true inside `export { } from \"...\"`", () => {
    const doc = `export { } from "@canvas-commons/`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(true);
  });

  it("is false for a plain string literal that merely looks like a specifier", () => {
    const doc = `const notAnImport = "@canvas-commons/`;
    expect(insideModuleSpecifier(contextAt(doc))).toBe(false);
  });
});

function fakeClient(overrides: Partial<TsClient>): TsClient {
  return {
    ready: Promise.resolve(true),
    registerDoc: async () => 0,
    updateDoc: async () => 0,
    completions: async () => [],
    completionDetails: async () => null,
    diagnostics: async () => [],
    disposeDoc: () => {},
    ...overrides,
  };
}

// Item 6: an entry TS flagged as needing an import (`hasAction: true`) whose
// completionDetails comes back null (the worker withheld it — every code
// action TS proposed touched a file other than the active doc) must not
// fall back to inserting the bare, now-unresolved symbol.
describe("tsCompletionSource — apply path drops a completion whose import action is unavailable", () => {
  it("does not dispatch any change when hasAction is true and completionDetails resolves null", async () => {
    const entry: TsCompletionEntry = {
      name: "Circle",
      kind: "class",
      sortText: "1",
      hasAction: true,
      source: "@canvas-commons/2d",
    };
    const client = fakeClient({
      completions: async () => [entry],
      completionDetails: async () => null,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const dispatch = vi.fn();
    const fakeView = { dispatch } as unknown as EditorView;

    const doc = "Ci";
    const state = EditorState.create({ doc, extensions: [javascript({ jsx: true, typescript: true })] });
    const context = new CompletionContext(state, doc.length, true);
    const source = tsCompletionSource({ client, docId: "d", fileName: "/f", getDocVersion: () => 0 });
    const result = await source(context);
    expect(result).not.toBeNull();
    const option = result?.options.find((o) => o.label === "Circle");
    expect(option).toBeTruthy();

    expect(typeof option?.apply).toBe("function");
    (option?.apply as (view: EditorView, completion: typeof option, from: number, to: number) => void)(
      fakeView,
      option,
      0,
      doc.length,
    );
    // apply's own work is async (fire-and-forget from CM's perspective) —
    // flush microtasks so the awaited completionDetails call resolves.
    await Promise.resolve();
    await Promise.resolve();

    expect(dispatch).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Circle"));
    warn.mockRestore();
  });

  it("still applies a plain completion (hasAction false) without calling completionDetails", async () => {
    const entry: TsCompletionEntry = { name: "localVar", kind: "var", sortText: "1", hasAction: false };
    const completionDetails = vi.fn(async () => null);
    const client = fakeClient({ completions: async () => [entry], completionDetails });
    const dispatch = vi.fn();
    const fakeView = { dispatch } as unknown as EditorView;

    const doc = "loc";
    const state = EditorState.create({ doc, extensions: [javascript({ jsx: true, typescript: true })] });
    const context = new CompletionContext(state, doc.length, true);
    const source = tsCompletionSource({ client, docId: "d", fileName: "/f", getDocVersion: () => 0 });
    const result = await source(context);
    const option = result?.options.find((o) => o.label === "localVar");

    expect(typeof option?.apply).toBe("function");
    (option?.apply as (view: EditorView, completion: typeof option, from: number, to: number) => void)(
      fakeView,
      option,
      0,
      doc.length,
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(completionDetails).not.toHaveBeenCalled();
  });
});
