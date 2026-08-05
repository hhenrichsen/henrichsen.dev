import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { isImportAllowed, isSymbolImported, planImportInsertion } from "../src/import-insertion";

function stateFor(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [javascript({ jsx: true, typescript: true })],
  });
}

function apply(doc: string, plan: { from: number; to: number; insert: string }): string {
  return doc.slice(0, plan.from) + plan.insert + doc.slice(plan.to);
}

describe("isImportAllowed", () => {
  it("allows the two packages the compiler always resolves", () => {
    expect(isImportAllowed("@canvas-commons/core")).toBe(true);
    expect(isImportAllowed("@canvas-commons/2d")).toBe(true);
  });

  it("allows their @motion-canvas/* aliases", () => {
    expect(isImportAllowed("@motion-canvas/core")).toBe(true);
    expect(isImportAllowed("@motion-canvas/2d")).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isImportAllowed("lodash")).toBe(false);
  });
});

describe("isSymbolImported", () => {
  it("finds a symbol in a single-line named import", () => {
    const doc = `import { Circle, Rect } from "@canvas-commons/2d";\n`;
    expect(isSymbolImported(stateFor(doc), "Circle", "@canvas-commons/2d")).toBe(true);
  });

  it("finds a symbol in a multi-line named import", () => {
    const doc = `import {\n  Circle,\n  Rect,\n} from "@canvas-commons/2d";\n`;
    expect(isSymbolImported(stateFor(doc), "Rect", "@canvas-commons/2d")).toBe(true);
  });

  it("does not match a symbol imported from a different package", () => {
    const doc = `import { Circle } from "@canvas-commons/core";\n`;
    expect(isSymbolImported(stateFor(doc), "Circle", "@canvas-commons/2d")).toBe(false);
  });

  it("does not count an aliased import as the aliased-away name", () => {
    const doc = `import { Circle as C } from "@canvas-commons/2d";\n`;
    expect(isSymbolImported(stateFor(doc), "Circle", "@canvas-commons/2d")).toBe(false);
  });

  it("recognizes the same symbol imported under the @motion-canvas/* alias", () => {
    const doc = `import { Circle } from "@motion-canvas/2d";\n`;
    expect(isSymbolImported(stateFor(doc), "Circle", "@canvas-commons/2d")).toBe(true);
  });

  it("ignores a commented-out import", () => {
    const doc = `// import { Circle } from "@canvas-commons/2d";\n`;
    expect(isSymbolImported(stateFor(doc), "Circle", "@canvas-commons/2d")).toBe(false);
  });

  it("returns false when the symbol isn't imported at all", () => {
    expect(isSymbolImported(stateFor(""), "Circle", "@canvas-commons/2d")).toBe(false);
  });
});

describe("planImportInsertion", () => {
  it("returns null for a disallowed package", () => {
    expect(planImportInsertion(stateFor(""), "debounce", "lodash")).toBeNull();
  });

  it("returns null when the symbol is already imported", () => {
    const doc = `import { Circle } from "@canvas-commons/2d";\n`;
    expect(planImportInsertion(stateFor(doc), "Circle", "@canvas-commons/2d")).toBeNull();
  });

  it("extends an existing single-line import", () => {
    const doc = `import { Rect } from "@canvas-commons/2d";\n\nexport default 1;\n`;
    const plan = planImportInsertion(stateFor(doc), "Circle", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    const rewritten = apply(doc, plan!);
    expect(rewritten).toContain('import { Circle, Rect } from "@canvas-commons/2d";');
    expect(rewritten.match(/@canvas-commons\/2d/g)).toHaveLength(1);
  });

  it("extends an existing multiline import without disturbing its structure", () => {
    const doc = `import {\n  Rect,\n  Circle,\n} from "@canvas-commons/2d";\n\nexport default 1;\n`;
    const plan = planImportInsertion(stateFor(doc), "Txt", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    const rewritten = apply(doc, plan!);
    const state = stateFor(rewritten);
    expect(isSymbolImported(state, "Txt", "@canvas-commons/2d")).toBe(true);
    expect(isSymbolImported(state, "Rect", "@canvas-commons/2d")).toBe(true);
    expect(isSymbolImported(state, "Circle", "@canvas-commons/2d")).toBe(true);
    expect(rewritten).toContain("import { Txt,\n  Rect,\n  Circle,\n} from");
  });

  it("does not insert inside a multiline import from a different package", () => {
    const doc = `import {\n  createRef,\n  useLogger,\n} from "@canvas-commons/core";\n\nexport default 1;\n`;
    const plan = planImportInsertion(stateFor(doc), "Circle", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    const rewritten = apply(doc, plan!);
    expect(rewritten).toContain(
      'import {\n  createRef,\n  useLogger,\n} from "@canvas-commons/core";',
    );
    const state = stateFor(rewritten);
    expect(isSymbolImported(state, "Circle", "@canvas-commons/2d")).toBe(true);
  });

  it("extends the @motion-canvas/* spelling in place rather than adding a duplicate import", () => {
    const doc = `import { Circle } from "@motion-canvas/2d";\n\nexport default 1;\n`;
    const plan = planImportInsertion(stateFor(doc), "Rect", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    const rewritten = apply(doc, plan!);
    expect(rewritten.match(/from ["']@(motion-canvas|canvas-commons)\/2d["']/g)).toHaveLength(1);
    const state = stateFor(rewritten);
    expect(isSymbolImported(state, "Rect", "@canvas-commons/2d")).toBe(true);
  });

  it("inserts a new import after the last existing import block", () => {
    const doc = `import { createRef } from "@canvas-commons/core";\n\nexport default 1;\n`;
    const plan = planImportInsertion(stateFor(doc), "makeScene2D", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    expect(plan!.insert).toBe(`\nimport { makeScene2D } from '@canvas-commons/2d';`);
    const rewritten = apply(doc, plan!);
    expect(rewritten.indexOf("makeScene2D")).toBeGreaterThan(rewritten.indexOf("createRef"));
  });

  it("inserts a new import at the top of a document with no existing imports", () => {
    const doc = `export default 1;\n`;
    const plan = planImportInsertion(stateFor(doc), "Circle", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    expect(plan!.from).toBe(0);
    expect(plan!.to).toBe(0);
    expect(plan!.insert).toBe(`import { Circle } from '@canvas-commons/2d';\n`);
  });

  it("places the new import within document bounds when the last import has no trailing newline (EOF)", () => {
    const doc = `import { createRef } from "@canvas-commons/core";`;
    const plan = planImportInsertion(stateFor(doc), "Circle", "@canvas-commons/2d");
    expect(plan).not.toBeNull();
    expect(plan!.from).toBeLessThanOrEqual(doc.length);
    expect(plan!.to).toBeLessThanOrEqual(doc.length);
    const rewritten = apply(doc, plan!);
    const state = stateFor(rewritten);
    expect(isSymbolImported(state, "createRef", "@canvas-commons/core")).toBe(true);
    expect(isSymbolImported(state, "Circle", "@canvas-commons/2d")).toBe(true);
  });
});
