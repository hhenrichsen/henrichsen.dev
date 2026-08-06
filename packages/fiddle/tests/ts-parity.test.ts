// Verifies the TS-backed completion/auto-import path handles: bare-identifier
// completion and auto-import for @canvas-commons/{core,2d} exports, JSX
// attribute-name completion against a component's real props type, and every
// auto-import shape (fresh import, extend an existing named-import list —
// including through the @motion-canvas/* paths alias, extend a multiline
// import, insert with no trailing newline at EOF) via real
// `completionEntryDetails` code actions.
import { describe, it, expect, beforeAll } from "vitest";
import ts from "typescript";
import { isAllowlistedSpecifier } from "../src/ts-protocol";
import { buildTestEnv, type TestTsEnv } from "./helpers/ts-env";

let testEnv: TestTsEnv;
let fileCounter = 0;

function freshFile(text: string): { fileName: string; source: string } {
  fileCounter += 1;
  const fileName = `/fiddles/parity-${fileCounter}/index.tsx`;
  testEnv.env.createFile(fileName, text);
  return { fileName, source: text };
}

// Finds the auto-import candidate entry for `target` at `pos`, and applies
// its (real, TS-authored) code action to `source` the same way
// ts-completion.ts's apply callback does: primary insert (the completion
// text itself) plus every same-file text change the code action carries.
function completeAndApplyImport(
  fileName: string,
  source: string,
  pos: number,
  target: string,
): { rewritten: string; description: string } | null {
  const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, pos, {
    includeCompletionsForModuleExports: true,
    includeCompletionsForImportStatements: true,
  });
  const entry = info?.entries.find((e) => e.name === target && e.source);
  if (!entry) return null;
  expect(isAllowlistedSpecifier(entry.source as string)).toBe(true);

  const details = testEnv.env.languageService.getCompletionEntryDetails(
    fileName,
    pos,
    entry.name,
    ts.getDefaultFormatCodeSettings(),
    entry.source,
    undefined,
    entry.data,
  );
  const action = details?.codeActions?.[0];
  if (!action) return null;

  const ownChanges = action.changes.find((c) => c.fileName === fileName);
  expect(ownChanges).toBeTruthy();
  expect(action.changes.every((c) => c.fileName === fileName)).toBe(true); // cross-file edits would fail this

  // Apply every text change plus the primary insert (the identifier itself,
  // matching what the word-completion already put at `pos` in a live
  // editor) — sorted back-to-front so earlier spans stay valid.
  const edits = [...(ownChanges?.textChanges ?? [])].sort((a, b) => b.span.start - a.span.start);
  let rewritten = source;
  for (const edit of edits) {
    rewritten = rewritten.slice(0, edit.span.start) + edit.newText + rewritten.slice(edit.span.start + edit.span.length);
  }
  return { rewritten, description: action.description };
}

describe("ts parity — bare-identifier symbol completions", () => {
  beforeAll(() => {
    testEnv = buildTestEnv();
  }, 60_000);

  it("offers an unimported @canvas-commons/2d export by partial name", () => {
    const { fileName, source } = freshFile("const x = Ci");
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, source.length, {
      includeCompletionsForModuleExports: true,
    });
    const names = info?.entries.map((e) => e.name) ?? [];
    expect(names).toContain("Circle");
  });

  it("offers an unimported @canvas-commons/core export by partial name", () => {
    const { fileName, source } = freshFile("const x = crea");
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, source.length, {
      includeCompletionsForModuleExports: true,
    });
    const names = info?.entries.map((e) => e.name) ?? [];
    expect(names).toContain("createRef");
  });

  it("the raw LS DOES surface off-allowlist entries here — proves the bridge-level filter is load-bearing, not redundant", () => {
    const { fileName, source } = freshFile("const x = Highlight");
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, source.length, {
      includeCompletionsForModuleExports: true,
    });
    const offPackage = (info?.entries ?? []).filter((e) => e.source && !isAllowlistedSpecifier(e.source));
    // A real, nonzero count: if TS ever stopped surfacing these unfiltered,
    // this test would need to change, not silently pass either way.
    expect(offPackage.length).toBeGreaterThan(0);
  });
});

describe("ts parity — JSX attribute-name completion against real prop types", () => {
  it("offers a built-in component's real prop (Circle.fill)", () => {
    const { fileName, source } = freshFile(`import { Circle } from "@canvas-commons/2d";\nconst x = <Circle fi`);
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, source.length, {});
    const names = (info?.entries ?? []).map((e) => e.name);
    expect(names).toContain("fill");
  });

  it("offers a user-defined component's own typed prop (the PulseProps `amount` shape)", () => {
    const { fileName, source } = freshFile(`import { Circle, signal } from "@canvas-commons/2d";
import type { CircleProps } from "@canvas-commons/2d";
import type { SignalValue, SimpleSignal } from "@canvas-commons/core";

interface PulseProps extends CircleProps {
  amount?: SignalValue<number>;
}

class Pulse extends Circle {
  @signal()
  public declare readonly amount: SimpleSignal<number, this>;

  public constructor(props: PulseProps) {
    super(props);
  }
}

const x = <Pulse amo`);
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, source.length, {});
    const names = (info?.entries ?? []).map((e) => e.name);
    expect(names).toContain("amount");
  });

  it("excludes an attribute already present on the element (parity with the old excludes-used-attributes behavior)", () => {
    const { fileName, source } = freshFile(
      `import { Circle } from "@canvas-commons/2d";\nconst x = <Circle fill={"red"} si`,
    );
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, source.length, {});
    const names = (info?.entries ?? []).map((e) => e.name);
    expect(names).toContain("size");
    expect(names).not.toContain("fill");
  });
});

describe("ts parity — auto-import shapes via real completionEntryDetails code actions", () => {
  it("fresh import: no existing imports at all", () => {
    const { fileName, source } = freshFile(`const x = Ci`);
    const result = completeAndApplyImport(fileName, source, source.length, "Circle");
    expect(result).not.toBeNull();
    expect(result!.rewritten).toMatch(/import \{ Circle \} from "@canvas-commons\/2d";/);
  });

  it("extends an existing single-line same-package import in place (no duplicate import statement)", () => {
    const original = `import { Rect } from "@canvas-commons/2d";\nconst x = Ci`;
    const { fileName } = freshFile(original);
    const result = completeAndApplyImport(fileName, original, original.length, "Circle");
    expect(result).not.toBeNull();
    expect(result!.rewritten).toContain('import { Circle, Rect } from "@canvas-commons/2d";');
    expect(result!.rewritten.match(/@canvas-commons\/2d/g)?.length).toBe(1);
  });

  it("extends an existing @motion-canvas/* aliased import in place, via the paths mapping — not a second import", () => {
    const original = `import { Circle } from "@motion-canvas/2d";\nconst x = Re`;
    const { fileName } = freshFile(original);
    const result = completeAndApplyImport(fileName, original, original.length, "Rect");
    expect(result).not.toBeNull();
    expect(result!.rewritten).toContain('import { Circle, Rect } from "@motion-canvas/2d";');
    expect(result!.rewritten.match(/from ["'](@motion-canvas|@canvas-commons)\/2d["']/g)?.length).toBe(1);
  });

  it("extends an existing multiline import without disturbing its structure", () => {
    const original = `import {\n  Rect,\n} from "@canvas-commons/2d";\nconst x = Ci`;
    const { fileName } = freshFile(original);
    const result = completeAndApplyImport(fileName, original, original.length, "Circle");
    expect(result).not.toBeNull();
    // Structural, not whitespace-exact: default FormatCodeSettings picks its
    // own indent width, which needn't match the source's — the contract is
    // one multiline import block with both specifiers, not a byte-identical
    // re-indent of the untouched `Rect,` line.
    expect(result!.rewritten.match(/@canvas-commons\/2d/g)?.length).toBe(1);
    expect(result!.rewritten).toMatch(/import \{\s*Circle,\s*Rect,\s*\} from "@canvas-commons\/2d";/);
  });

  it("places a new import within document bounds when the source has no trailing newline (EOF)", () => {
    const original = `import { createRef } from "@canvas-commons/core";`;
    const { fileName } = freshFile(`${original}\nconst x = Ci`);
    const result = completeAndApplyImport(fileName, `${original}\nconst x = Ci`, `${original}\nconst x = Ci`.length, "Circle");
    expect(result).not.toBeNull();
    expect(result!.rewritten).toMatch(/import \{ Circle \} from "@canvas-commons\/2d";/);
    expect(result!.rewritten).toContain(original);
  });

  it("a symbol already imported never offers a redundant auto-import candidate", () => {
    const original = `import { Circle } from "@canvas-commons/2d";\nconst x = Ci`;
    const { fileName } = freshFile(original);
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, original.length, {
      includeCompletionsForModuleExports: true,
    });
    const circleEntries = (info?.entries ?? []).filter((e) => e.name === "Circle");
    // Exactly one — the in-scope local completion — never zero (a real
    // baseline: `Circle` must actually be offered here) and never a second
    // "add import" duplicate. The old planImportInsertion's
    // isSymbolImported() no-op guard is now enforced by TS's own dedup
    // instead of a hand-rolled check.
    expect(circleEntries.length).toBe(1);
  });
});
