import { describe, it, expect } from "vitest";
import { compileFiddle } from "../src/compiler";

describe("compileFiddle — import allowlist", () => {
  it("maps @motion-canvas/core to @canvas-commons/core", () => {
    const { code, diagnostics } = compileFiddle(`import { Vector2 } from "@motion-canvas/core";`);
    expect(diagnostics).toEqual([]);
    expect(code).toContain('"@canvas-commons/core"');
    expect(code).not.toContain("@motion-canvas/core");
  });

  it("passes @canvas-commons/core through unchanged", () => {
    const { code, diagnostics } = compileFiddle(`import { Vector2 } from "@canvas-commons/core";`);
    expect(diagnostics).toEqual([]);
    expect(code).toContain('"@canvas-commons/core"');
  });

  it("produces an error diagnostic for an unsupported deep subpath", () => {
    const { diagnostics } = compileFiddle(
      `import { createSignal } from "@motion-canvas/core/lib/signals";`,
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ severity: "error" });
    expect(diagnostics[0].message).toContain("@motion-canvas/core/lib/signals");
  });

  it("produces an error diagnostic for an unknown bare package", () => {
    const { diagnostics } = compileFiddle(`import { debounce } from "lodash";`);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ severity: "error" });
  });

  it("produces an error diagnostic for `export {x} from` an unknown package", () => {
    const { diagnostics } = compileFiddle(`export { debounce } from "lodash";`);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
  });

  it("produces an error diagnostic for `export * from` an unknown package", () => {
    const { diagnostics } = compileFiddle(`export * from "lodash";`);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
  });

  it("produces an error diagnostic for a literal dynamic import of an unknown package", () => {
    const { diagnostics } = compileFiddle(`const mod = await import("lodash");`);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
  });

  it("produces an error diagnostic for a dynamic import of a variable", () => {
    const { diagnostics } = compileFiddle(
      `const name = "lodash";\nconst mod = await import(name);`,
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
    expect(diagnostics[0].message).toContain("string literal");
  });

  it("produces an error diagnostic for a dynamic import of a template literal", () => {
    const { diagnostics } = compileFiddle("const mod = await import(`lodash`);");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
    expect(diagnostics[0].message).toContain("string literal");
  });

  it("produces an error diagnostic for a relative import", () => {
    const { diagnostics } = compileFiddle(`import { helper } from "./helper";`);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
  });

  it("lets a named package through via extraSpecifiers", () => {
    const { code, diagnostics } = compileFiddle(
      `import { thing } from "@my-org/component-library";`,
      { extraSpecifiers: ["@my-org/component-library"] },
    );
    expect(diagnostics).toEqual([]);
    expect(code).toContain('"@my-org/component-library"');
  });
});
