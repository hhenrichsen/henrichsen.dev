import { describe, it, expect } from "vitest";
import { autoCollapse } from "../src/plugin";

describe("autoCollapse (indentation heuristic)", () => {
  it("collapses an unchanged run of at least MIN_RUN (4) lines", () => {
    const lines = [
      "function outer() {",
      "  const a = 1;",
      "  const b = 2;",
      "  const c = 3;",
      "  const d = 4;",
      "  const e = 5;",
      "  const f = 6;",
      "  const changed = 99;",
      "  return changed;",
      "}",
    ];
    const collapsed = autoCollapse(lines, [8]);
    expect(collapsed).toEqual(new Set([2, 3, 4, 5]));
  });

  it("keeps changed lines plus their ±2 context out of the collapse set", () => {
    const lines = [
      "function outer() {",
      "  const a = 1;",
      "  const b = 2;",
      "  const c = 3;",
      "  const changed = 99;",
      "  const d = 4;",
      "  const e = 5;",
      "  return changed;",
      "}",
    ];
    const collapsed = autoCollapse(lines, [5]);
    for (const n of [3, 4, 5, 6, 7]) expect(collapsed.has(n)).toBe(false);
  });

  it("does not collapse a run shorter than MIN_RUN", () => {
    const lines = [
      "function outer() {",
      "  const a = 1;",
      "  const b = 2;",
      "  const changed = 3;",
      "  return changed;",
      "}",
    ];
    const collapsed = autoCollapse(lines, [4]);
    expect(collapsed.size).toBe(0);
  });

  it("keeps the enclosing scope opener/closer lines out of a real collapsed run", () => {
    const lines = [
      "function outer() {",
      "  if (true) {",
      "    const a = 1;",
      "    const b = 2;",
      "    const c = 3;",
      "    const d = 4;",
      "    const e = 5;",
      "    const f = 6;",
      "    const changed = 7;",
      "  }",
      "}",
    ];
    const collapsed = autoCollapse(lines, [9]);
    expect(collapsed).toEqual(new Set([3, 4, 5, 6]));
    for (const n of [1, 2, 10, 11]) expect(collapsed.has(n)).toBe(false);
  });
});
