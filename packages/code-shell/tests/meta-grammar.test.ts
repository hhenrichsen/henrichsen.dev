import { describe, it, expect } from "vitest";
import { parseBraceRanges, tokenizeMeta, MAX_META_LINE } from "../src/shared";
import { parseMeta, RESERVED_LANGS } from "../src/plugin";
import { TERMINAL_LANGS } from "../src/terminal";

describe("parseBraceRanges", () => {
  it("expands single numbers and ranges", () => {
    expect([...parseBraceRanges("1,3-5")]).toEqual([1, 3, 4, 5]);
  });

  it("drops a range past the ceiling instead of expanding it", () => {
    const start = Date.now();
    const out = parseBraceRanges("1-999999999");
    expect(out.size).toBe(0);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("keeps the last in-bounds line and drops the first out-of-bounds one", () => {
    expect(parseBraceRanges(`${MAX_META_LINE},${MAX_META_LINE + 1}`)).toEqual(
      new Set([MAX_META_LINE]),
    );
  });

  it("honours a caller-supplied ceiling", () => {
    expect([...parseBraceRanges("1-10", 3)]).toEqual([]);
    expect([...parseBraceRanges("1-3", 3)]).toEqual([1, 2, 3]);
  });
});

describe("parseMeta — unbounded highlight ranges", () => {
  it("neither hangs nor allocates on a runaway bare range", () => {
    const start = Date.now();
    expect(parseMeta("{1-999999999}").highlights.size).toBe(0);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it("neither hangs nor allocates on a runaway named range", () => {
    expect(parseMeta("ins={1-999999999}").ins.size).toBe(0);
  });
});

describe("tokenizeMeta", () => {
  it("keeps a quoted value whole rather than splitting it into flags", () => {
    const { values, flags } = tokenizeMeta('title="a fiddle demo" autoplay');
    expect(values.get("title")).toBe("a fiddle demo");
    expect(flags).toEqual(["autoplay"]);
  });

  it("reads single-quoted values too", () => {
    expect(tokenizeMeta("title='My Title'").values.get("title")).toBe("My Title");
  });

  it("never reports a word inside a quoted value as a bare flag", () => {
    expect(tokenizeMeta('caption="autoplay poster=1"').flags).toEqual([]);
  });

  it("collects bare flags in order", () => {
    expect(tokenizeMeta("motion-canvas autoplay").flags).toEqual([
      "motion-canvas",
      "autoplay",
    ]);
  });

  it("reads unquoted values as pairs, not flags", () => {
    const { values, flags } = tokenizeMeta("width=1920 height=1080 autoplay");
    expect(values.get("width")).toBe("1920");
    expect(values.get("height")).toBe("1080");
    expect(flags).toEqual(["autoplay"]);
  });
});

describe("RESERVED_LANGS", () => {
  it("is composed from the terminal renderer's own list", () => {
    for (const lang of TERMINAL_LANGS) expect(RESERVED_LANGS.has(lang)).toBe(true);
    expect(RESERVED_LANGS.has("motion-canvas")).toBe(true);
    expect(RESERVED_LANGS.has("fiddle")).toBe(true);
  });
});
