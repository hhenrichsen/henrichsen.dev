import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";
import { compileFiddle } from "../src/compiler";

const require = createRequire(import.meta.url);

function fileUrlFor(specifier: string): string {
  return pathToFileURL(require.resolve(specifier)).href;
}

// Test-only glue standing in for the import map a real fiddle frame document
// serves: remaps the compiled output's bare specifiers to the installed
// packages' file:// URLs so plain dynamic import() can resolve them in node.
function remapForExecution(code: string): string {
  return code
    .split("@canvas-commons/2d/jsx-runtime")
    .join(fileUrlFor("@canvas-commons/2d/jsx-runtime"))
    .split("@canvas-commons/2d")
    .join(fileUrlFor("@canvas-commons/2d"))
    .split("@canvas-commons/core")
    .join(fileUrlFor("@canvas-commons/core"));
}

async function importCompiled(code: string): Promise<Record<string, unknown>> {
  const dir = mkdtempSync(join(tmpdir(), "fiddle-exec-"));
  const filePath = join(dir, "compiled.mjs");
  writeFileSync(filePath, remapForExecution(code));
  try {
    return (await import(pathToFileURL(filePath).href)) as Record<string, unknown>;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("compileFiddle — execution smoke", () => {
  it("compiles a @initial/@signal component and reaches real canvas-commons runtime wiring", async () => {
    const source = `
      import { initial, signal, Node } from "@motion-canvas/2d";

      export class Counter extends Node {
        @initial(5)
        @signal()
        public declare readonly value: unknown;
      }
    `;

    const { code, diagnostics } = compileFiddle(source);
    expect(diagnostics).toEqual([]);
    expect(code).not.toMatch(/^\s*@\w+/m);
    expect(code).not.toMatch(/\bdeclare\b/);

    const moduleExports = await importCompiled(code);
    const CounterClass = moduleExports.Counter as new (...args: unknown[]) => unknown;
    expect(typeof CounterClass).toBe("function");

    // Node's constructor calls useScene(), which requires a live scene on
    // motion-canvas's (unexported) SceneStack — unavailable outside a
    // running Player/Presenter. Reaching exactly this error, rather than an
    // import or decorator-wiring failure, confirms the compiled output is
    // valid JS that correctly reaches canvas-commons' real component
    // machinery; instantiating with a live scene is exercised by the
    // browser-side harness, not this node-environment test.
    expect(() => new CounterClass({})).toThrow(/scene is not available/i);
  });
});
