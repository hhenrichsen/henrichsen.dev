import { describe, it, expect } from "vitest";
import type { Code } from "mdast";
import { isFiddleBlock } from "../src/remark-motion-canvas";

function makeCode(overrides: Partial<Code>): Code {
  return {
    type: "code",
    value: "",
    ...overrides,
  };
}

describe("isFiddleBlock", () => {
  it("detects lang=tsx with fiddle meta keyword", () => {
    expect(isFiddleBlock(makeCode({ lang: "tsx", meta: "fiddle" }))).toBe(true);
  });

  it("detects fiddle keyword alongside other meta", () => {
    expect(
      isFiddleBlock(makeCode({ lang: "tsx", meta: 'fiddle title="Foo"' })),
    ).toBe(true);
  });

  it("rejects plain tsx block without the fiddle keyword", () => {
    expect(isFiddleBlock(makeCode({ lang: "tsx" }))).toBe(false);
  });

  it("rejects a non-tsx lang even with the fiddle keyword in meta", () => {
    expect(isFiddleBlock(makeCode({ lang: "ts", meta: "fiddle" }))).toBe(false);
  });

  it("rejects fiddle as a substring in meta", () => {
    expect(
      isFiddleBlock(makeCode({ lang: "tsx", meta: 'title="fiddlestick"' })),
    ).toBe(false);
  });

  it("rejects block with no lang", () => {
    expect(isFiddleBlock(makeCode({}))).toBe(false);
  });
});
