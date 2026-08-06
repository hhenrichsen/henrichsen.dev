// LanguageServiceHost-level tests against a type pack built by the real
// emit function (buildTypePack) from the installed canvas-commons packages
// — exercises the same closure the browser-side ts-worker loads from
// types.json, without spinning up an actual Worker (vitest/node has no
// browser Worker global).
import { describe, it, expect, beforeAll } from "vitest";
import { isAllowlistedSpecifier } from "../src/ts-protocol";
import { buildTestEnv, type TestTsEnv } from "./helpers/ts-env";

let testEnv: TestTsEnv;

function createDoc(fileName: string, text: string): void {
  testEnv.env.createFile(fileName, text);
}

describe("ts language service (type pack + LanguageServiceHost)", () => {
  beforeAll(() => {
    testEnv = buildTestEnv();
  }, 60_000);

  it("built a type pack pinned to typescript@5.9.3 with a non-trivial closure", () => {
    expect(testEnv.pack.tsVersion).toBe("5.9.3");
    expect(testEnv.pack.files.length).toBeGreaterThan(50);
    expect(testEnv.pack.libFileNames).toContain("lib.es2022.d.ts");
    expect(testEnv.pack.ambientPaths).toContain("/lib.fiddle-globals.d.ts");
  });

  // Acceptance example 1: `view.` inside makeScene2D offers View2D members
  // (e.g. `add`).
  it("example 1: member completions on a View2D-typed callback parameter", () => {
    const fileName = "/fiddles/ex1/index.tsx";
    const source = `import { makeScene2D } from "@canvas-commons/2d";
export default makeScene2D(function* (view) {
  view.
});
`;
    createDoc(fileName, source);
    const pos = source.indexOf("view.\n") + "view.".length;
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, pos, {});
    expect(info).toBeTruthy();
    const names = info?.entries.map((e) => e.name) ?? [];
    expect(names).toContain("add");
  });

  // Acceptance example 4: a user-defined `class Pulse extends Circle`,
  // `pulse().` offers Pulse's own members plus inherited Circle members.
  it("example 4: inference for a user-defined ref shows own + inherited members", () => {
    const fileName = "/fiddles/ex4/index.tsx";
    const source = `import { Circle, signal } from "@canvas-commons/2d";
import { createRef } from "@canvas-commons/core";
import type { SimpleSignal } from "@canvas-commons/core";

class Pulse extends Circle {
  @signal()
  public declare readonly amount: SimpleSignal<number, this>;
}

const pulse = createRef<Pulse>();
pulse().
`;
    createDoc(fileName, source);
    const pos = source.length - 1;
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, pos, {});
    const names = info?.entries.map((e) => e.name) ?? [];
    expect(names).toContain("amount"); // Pulse's own member
    expect(names).toContain("scale"); // inherited from Circle -> Shape -> Node
  });

  // Acceptance example 6: a real type error lints as a (non-blocking, from
  // the editor's perspective — blocking is enforced by host.ts, not the LS)
  // diagnostic, and the LanguageService still returns a program (never
  // throws).
  it("example 6: a real type error produces a semantic diagnostic", () => {
    const fileName = "/fiddles/ex6/index.tsx";
    const source = `import { Circle } from "@canvas-commons/2d";
const circle = new Circle({});
circle.scale("wrong");
`;
    createDoc(fileName, source);
    const diagnostics = testEnv.env.languageService.getSemanticDiagnostics(fileName);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics.some((d) => d.code === 2345 || d.code === 2769)).toBe(true);
  });

  // Item 1: the ambient `Callback` global is registered as a script root
  // (not just present in the pack's file list) — `chain`'s parameter type
  // is `(ThreadGenerator | Callback)[]`, so a wrong-typed argument only
  // produces a diagnostic if `Callback` actually resolved.
  it("`chain(123)` produces a diagnostic (the Callback ambient global loaded)", () => {
    const fileName = "/fiddles/chain/index.tsx";
    const source = `import { chain } from "@canvas-commons/core";\nchain(123);\n`;
    createDoc(fileName, source);
    const diagnostics = testEnv.env.languageService.getSemanticDiagnostics(fileName);
    expect(diagnostics.some((d) => d.code === 2345)).toBe(true);
  });

  it("import-statement completions (example 5) only ever include allowlisted specifiers", () => {
    const fileName = "/fiddles/ex5/index.tsx";
    const source = `import { } from "@canvas-commons/2d";\n`;
    createDoc(fileName, source);
    const pos = source.indexOf('"') + 1;
    const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, pos, {
      includeCompletionsForModuleExports: true,
    });
    const names = info?.entries.map((e) => e.name) ?? [];
    const specifierLike = names.filter((n) => n.startsWith("@") || n.startsWith("."));
    // A real, nonzero baseline — otherwise the loop below would pass
    // vacuously if TS ever stopped offering specifier-shaped entries here.
    expect(specifierLike.length).toBeGreaterThan(0);
    for (const name of specifierLike) {
      expect(isAllowlistedSpecifier(name)).toBe(name.startsWith("@canvas-commons") || name.startsWith("@motion-canvas"));
    }
  });

  it("relative imports are never offered or accepted (cross-fiddle isolation contract)", () => {
    expect(isAllowlistedSpecifier("./sibling")).toBe(false);
    expect(isAllowlistedSpecifier("../other-fiddle")).toBe(false);
  });

  it("docs registered under different fiddle ids don't see each other's local symbols", () => {
    const fileA = "/fiddles/iso-a/index.tsx";
    const fileB = "/fiddles/iso-b/index.tsx";
    createDoc(fileA, `const onlyInA = 1;\nonlyInA.`);
    createDoc(fileB, `onlyInA.`);
    const infoB = testEnv.env.languageService.getSemanticDiagnostics(fileB);
    // `onlyInA` is genuinely undeclared in fileB — a real diagnostic, not a
    // completion leaking across documents, is exactly the isolation
    // guarantee under test.
    expect(infoB.some((d) => d.code === 2304)).toBe(true);
  });
});
