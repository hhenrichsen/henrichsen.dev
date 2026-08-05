import { describe, it, expect } from "vitest";
import { compileFiddle } from "../src/compiler";

describe("compileFiddle — parse errors", () => {
  it("returns an error diagnostic instead of throwing", () => {
    expect(() => compileFiddle("const x = ;")).not.toThrow();
    const { diagnostics, code } = compileFiddle("const x = ;");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe("error");
    expect(code).toBe("");
  });

  it("reports a numeric offset for the error", () => {
    const { diagnostics } = compileFiddle("class {");
    expect(diagnostics[0].from).toBeGreaterThanOrEqual(0);
    expect(diagnostics[0].to).toBeGreaterThanOrEqual(0);
  });
});
