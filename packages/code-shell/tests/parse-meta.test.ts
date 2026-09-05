import { describe, it, expect } from "vitest";
import { parseMeta, isReservedFence } from "../src/plugin";

describe("parseMeta", () => {
  it("returns empty sets for null", () => {
    const meta = parseMeta(null);
    expect(meta.title).toBeUndefined();
    expect(meta.highlights.size).toBe(0);
  });

  it("parses title=\"...\"", () => {
    expect(parseMeta('title="index.ts"').title).toBe("index.ts");
  });

  it("parses src=\"...\"", () => {
    expect(parseMeta('src="./snippet.ts"').src).toBe("./snippet.ts");
  });

  it("parses before=\"...\" and after=\"...\"", () => {
    const meta = parseMeta('before="old.ts" after="new.ts"');
    expect(meta.before).toBe("old.ts");
    expect(meta.after).toBe("new.ts");
  });

  it("parses a bare {n,n-n} range as highlights", () => {
    expect([...parseMeta("{3,7-9}").highlights]).toEqual([3, 7, 8, 9]);
  });

  it("parses mark={...} as highlights", () => {
    expect([...parseMeta("mark={2,4}").highlights]).toEqual([2, 4]);
  });

  it("parses ins={...}", () => {
    const meta = parseMeta("ins={5-6}");
    expect([...meta.ins]).toEqual([5, 6]);
    expect(meta.hasIns).toBe(true);
  });

  it("parses del={...}", () => {
    const meta = parseMeta("del={1}");
    expect([...meta.del]).toEqual([1]);
    expect(meta.hasDel).toBe(true);
  });

  it("parses focus={...}", () => {
    expect([...parseMeta("focus={2-3}").focus]).toEqual([2, 3]);
  });

  it("parses collapse={...} and flags hasCollapse", () => {
    const meta = parseMeta("collapse={4-6}");
    expect([...meta.collapse]).toEqual([4, 5, 6]);
    expect(meta.hasCollapse).toBe(true);
  });

  it("does not confuse ins={...} with a bare highlight range", () => {
    // The bare-brace scan strips named `key={...}` ranges before matching, so
    // `ins={5-6}` alone must not also populate `highlights`.
    const meta = parseMeta("ins={5-6}");
    expect(meta.highlights.size).toBe(0);
  });

  it("reads a leading bare {n} range alongside a later ins={...}", () => {
    const meta = parseMeta("{2} ins={5}");
    expect([...meta.highlights]).toEqual([2]);
    expect([...meta.ins]).toEqual([5]);
  });

  it("sets collapsed for the bare `collapsed` keyword", () => {
    expect(parseMeta("collapsed").collapsed).toBe(true);
  });

  it("does not set collapsed from collapse={...} alone", () => {
    expect(parseMeta("collapse={1-2}").collapsed).toBe(false);
  });

  it("does not match `collapsed` as a substring of another word", () => {
    expect(parseMeta("uncollapsed").collapsed).toBe(false);
  });

  it("parses a combined meta string", () => {
    const meta = parseMeta('title="a.ts" {1,2} ins={4} del={5} focus={1-3} collapsed');
    expect(meta.title).toBe("a.ts");
    expect([...meta.highlights]).toEqual([1, 2]);
    expect([...meta.ins]).toEqual([4]);
    expect([...meta.del]).toEqual([5]);
    expect([...meta.focus]).toEqual([1, 2, 3]);
    expect(meta.collapsed).toBe(true);
  });
});

describe("parseMeta quoted-value masking", () => {
  it("does not read braces inside a quoted title as highlights", () => {
    const meta = parseMeta('title="Example {7}.ts"');
    expect(meta.highlights.size).toBe(0);
    expect(meta.title).toBe("Example {7}.ts");
  });

  it("does not read the word collapsed inside a quoted value", () => {
    const meta = parseMeta('src="./collapsed.ts"');
    expect(meta.collapsed).toBe(false);
    expect(meta.src).toBe("./collapsed.ts");
  });

  it("does not parse begins={5} as ins", () => {
    const meta = parseMeta("begins={5}");
    expect(meta.hasIns).toBe(false);
    expect(meta.ins.size).toBe(0);
  });
});

// The vocabulary the site preset supplies (astro.config.mjs).
const LANGS = new Set(["motion-canvas", "fiddle"]);
const META = ["motion-canvas", "fiddle"];

describe("isReservedFence", () => {
  it("does not treat reserved keywords inside quoted values as reservations", () => {
    expect(
      isReservedFence(
        { type: "code", lang: "ts", meta: 'title="demo fiddle example"', value: "" },
        LANGS,
        META,
      )
    ).toBe(false);
  });

  it("reserves the configured langs and meta keywords", () => {
    const reserved = (lang: string, meta: string | null) =>
      isReservedFence({ type: "code", lang, meta, value: "" }, LANGS, META);
    expect(reserved("motion-canvas", null)).toBe(true);
    expect(reserved("fiddle", null)).toBe(true);
    expect(reserved("tsx", "motion-canvas")).toBe(true);
  });

  it("reserves nothing but terminal langs when the preset supplies none", () => {
    expect(isReservedFence({ type: "code", lang: "fiddle", meta: null, value: "" })).toBe(false);
  });
});
