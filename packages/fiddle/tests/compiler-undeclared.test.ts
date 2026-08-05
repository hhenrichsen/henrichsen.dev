import { describe, it, expect } from "vitest";
import { compileFiddle } from "../src/compiler";

describe("compileFiddle — undeclared identifiers", () => {
  it("produces a warning diagnostic with the correct offsets", () => {
    const source = "const x = mysteryValue + 1;";
    const { diagnostics } = compileFiddle(source);
    const warning = diagnostics.find((d) => d.message.includes("mysteryValue"));
    expect(warning).toMatchObject({ severity: "warning" });
    expect(warning && source.slice(warning.from, warning.to)).toBe("mysteryValue");
  });

  it("does not suppress code output", () => {
    const { code, diagnostics } = compileFiddle("const x = mysteryValue + 1;");
    expect(diagnostics.some((d) => d.severity === "warning")).toBe(true);
    expect(code).toContain("mysteryValue");
  });

  it("does not warn on declared bindings or known globals", () => {
    const { diagnostics } = compileFiddle(
      "const value = 1; console.log(value, window, Math.max(1, 2));",
    );
    expect(diagnostics).toEqual([]);
  });
});
