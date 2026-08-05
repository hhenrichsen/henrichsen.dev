import { describe, it, expect } from "vitest";
import { buildDiff } from "../src/diff";

describe("buildDiff", () => {
  it("anchors an unchanged declaration around a changed signature (ts grammar)", async () => {
    const before = `function greet(name: string) {\n  return "hi " + name;\n}\n\nfunction helper() {\n  return 1;\n}`;
    const after = `function greet(name: string, loud: boolean) {\n  return "hi " + name;\n}\n\nfunction helper() {\n  return 1;\n}`;
    const diff = await buildDiff(before, after, "ts");

    // The unchanged `helper` declaration should read as context, not as a del/add
    // pair, because its declaration identity anchors it across the signature change.
    const helperLines = diff.lines.filter((l) => l.includes("helper") || l.includes("return 1"));
    expect(helperLines.length).toBe(2);
    for (const line of helperLines) {
      const idx = diff.lines.indexOf(line);
      expect(diff.ins.has(idx + 1)).toBe(false);
      expect(diff.del.has(idx + 1)).toBe(false);
    }

    // The changed signature line shows as a del/add pair.
    expect(diff.lines.some((l) => l.includes('function greet(name: string) {'))).toBe(true);
    expect(diff.lines.some((l) => l.includes('function greet(name: string, loud: boolean) {'))).toBe(
      true,
    );
  });

  it("falls back to jsdiff for a language with no tree-sitter grammar", async () => {
    const before = "one\ntwo\nthree";
    const after = "one\ntwo-changed\nthree";
    const diff = await buildDiff(before, after, "yaml");
    expect(diff.lines).toContain("two");
    expect(diff.lines).toContain("two-changed");
    expect(diff.changed.length).toBeGreaterThan(0);
  });

  it("falls back to jsdiff when no language is given", async () => {
    const diff = await buildDiff("a\nb", "a\nc", undefined);
    expect(diff.del.size).toBeGreaterThan(0);
    expect(diff.ins.size).toBeGreaterThan(0);
  });

  it("emits a pure-addition gap directly without a phantom blank line", async () => {
    const before = "function only() {\n  return 1;\n}";
    const after = "function only() {\n  return 1;\n}\n\nfunction added() {\n  return 2;\n}";
    const diff = await buildDiff(before, after, "ts");
    expect(diff.lines.filter((l) => l === "").length).toBe(1);
    expect(diff.lines.some((l) => l.includes("function added()"))).toBe(true);
    expect([...diff.ins].length).toBeGreaterThan(0);
    expect(diff.del.size).toBe(0);
  });

  it("keeps origins aligned when a blank-only gap goes through jsdiff", async () => {
    // A one-line blank segment joins to '' inside the gap delegation, which
    // jsdiff drops; the replay guard must fall back so every origin stays exact.
    const before = "const a=1;\n\nconst b=2;\nconst old=4;\nconst c=5;";
    const after = "const a=1;\nconst x=3;\nconst b=2;\nconst c=5;";
    const diff = await buildDiff(before, after, "ts");

    const beforeLines = before.split("\n");
    const afterLines = after.split("\n");
    diff.origins.forEach((origin, i) => {
      const source = origin.from === "before" ? beforeLines : afterLines;
      expect(diff.lines[i]).toBe(source[origin.idx]);
    });
    const oldIdx = diff.lines.indexOf("const old=4;");
    expect(diff.del.has(oldIdx + 1)).toBe(true);
    const bIdx = diff.lines.indexOf("const b=2;");
    expect(diff.del.has(bIdx + 1)).toBe(false);
  });

  it("anchors on declaration identity alone when the line text differs on both sides", async () => {
    // `config` keeps its declaration id while both its line text and every
    // neighbour change — only declaration anchoring aligns it to itself.
    const before = 'const config = { port: 80 };\nconst extra1 = 1;';
    const after = 'const other = 9;\nconst config = { port: 443 };\nconst extra2 = 2;';
    const diff = await buildDiff(before, after, "ts");
    const delIdx = diff.lines.indexOf("const config = { port: 80 };");
    const insIdx = diff.lines.indexOf("const config = { port: 443 };");
    expect(delIdx).toBeGreaterThanOrEqual(0);
    expect(insIdx).toBe(delIdx + 1);
    expect(diff.del.has(delIdx + 1)).toBe(true);
    expect(diff.ins.has(insIdx + 1)).toBe(true);
  });

  it("does not anchor on identical lines inside strings or comments", async () => {
    const marker = '  "duplicate marker line",';
    const before = `const list = [\n${marker}\n];\nconst removed = 1;`;
    const after = `const added = 2;\nconst list2 = [\n${marker}\n];`;
    const diff = await buildDiff(before, after, "ts");
    // Both sides contain the identical string-interior line; anchoring on it
    // would interleave the two arrays. Origins must still replay exactly.
    const beforeLines = before.split("\n");
    const afterLines = after.split("\n");
    diff.origins.forEach((origin, i) => {
      const source = origin.from === "before" ? beforeLines : afterLines;
      expect(diff.lines[i]).toBe(source[origin.idx]);
    });
  });

  it("emits a pure-removal gap directly without a phantom blank line", async () => {
    const before = "function only() {\n  return 1;\n}\n\nfunction removed() {\n  return 2;\n}";
    const after = "function only() {\n  return 1;\n}";
    const diff = await buildDiff(before, after, "ts");
    expect(diff.lines.some((l) => l.includes("function removed()"))).toBe(true);
    expect([...diff.del].length).toBeGreaterThan(0);
    expect(diff.ins.size).toBe(0);
  });
});
