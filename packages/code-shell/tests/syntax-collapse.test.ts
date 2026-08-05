import { describe, it, expect } from "vitest";
import { syntaxCollapse } from "../src/collapse";

const SAMPLE = `function outer() {
  const a = 1;
  const b = 2;
  const c = 3;
  const d = 4;
  const e = 5;
  const f = 6;
  return changed(a, f);
}

function changed(x: number, y: number): number {
  return x + y;
}`;

describe("syntaxCollapse", () => {
  it("returns null for a language with no tree-sitter grammar", async () => {
    expect(await syntaxCollapse("a\nb\nc\nd\ne\nf\n", "yaml", [1])).toBeNull();
  });

  it("returns null for no language", async () => {
    expect(await syntaxCollapse("a\nb\nc\nd\ne\nf\n", undefined, [1])).toBeNull();
  });

  it("collapses an unchanged run inside a TypeScript function body", async () => {
    const collapsed = await syntaxCollapse(SAMPLE, "ts", [8]);
    expect(collapsed).not.toBeNull();
    expect(collapsed?.has(3)).toBe(true);
    expect(collapsed?.has(4)).toBe(true);
  });

  it("keeps the function's opening and closing braces out of the collapse set", async () => {
    const collapsed = await syntaxCollapse(SAMPLE, "ts", [8]);
    expect(collapsed?.has(1)).toBe(false);
    expect(collapsed?.has(9)).toBe(false);
  });
});
