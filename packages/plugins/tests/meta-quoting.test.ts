import { describe, it, expect } from "vitest";
import type { Code } from "mdast";
import {
  isFiddleBlock,
  isMotionCanvasBlock,
  parseMeta,
  createFiddleNode,
} from "../src/remark-motion-canvas";
import { makeBlock } from "./helpers";

function makeCode(overrides: Partial<Code>): Code {
  return { type: "code", value: "", ...overrides };
}

describe("fence meta — words inside quoted values are not flags", () => {
  it('title="a fiddle demo" does not classify the fence as a fiddle', () => {
    expect(isFiddleBlock(makeCode({ lang: "tsx", meta: 'title="a fiddle demo"' }))).toBe(
      false,
    );
  });

  it('caption="a motion-canvas walkthrough" does not classify the fence as motion-canvas', () => {
    expect(
      isMotionCanvasBlock(
        makeCode({ lang: "tsx", meta: 'caption="a motion-canvas walkthrough"' }),
      ),
    ).toBe(false);
  });

  it('caption="autoplay" does not enable autoplay', () => {
    expect(parseMeta('caption="autoplay"').autoplay).toBeUndefined();
  });

  it('caption="poster=1" does not reach the poster parser', () => {
    expect(() => parseMeta('caption="poster=1"')).not.toThrow();
    expect(parseMeta('caption="poster=1"').poster).toBeUndefined();
  });

  it('title="width=99" does not set a width', () => {
    expect(parseMeta('title="width=99"').width).toBeUndefined();
  });

  it("still reads real bare flags and unquoted values alongside a quoted one", () => {
    const meta = parseMeta('fiddle title="a fiddle demo" autoplay width=800 poster=2');
    expect(meta).toEqual({
      title: "a fiddle demo",
      autoplay: true,
      width: 800,
      poster: 2,
    });
    expect(isFiddleBlock(makeCode({ lang: "tsx", meta: 'fiddle title="a fiddle demo"' }))).toBe(
      true,
    );
  });

  it("strips only the bare fiddle keyword, never one inside a quoted value", () => {
    const node = createFiddleNode(
      makeBlock({ title: "a fiddle demo" }),
      makeCode({ lang: "tsx", meta: 'title="a fiddle demo"' }),
    );
    expect(JSON.stringify(node)).toContain("a fiddle demo");
  });
});

describe("fiddle figure attributes", () => {
  it("emits exactly one data-width and one data-height when the fence declares them", () => {
    const node = createFiddleNode(
      makeBlock({ width: 800, height: 600 }),
      makeCode({ lang: "tsx" }),
    );
    const named = (name: string) => node.attributes.filter((a) => a.name === name);
    expect(named("data-width")).toHaveLength(1);
    expect(named("data-height")).toHaveLength(1);
    expect(named("data-width")[0]!.value).toBe("800");
    expect(named("data-height")[0]!.value).toBe("600");
  });

  it("emits exactly one pair carrying the defaults when the fence declares none", () => {
    const node = createFiddleNode(makeBlock(), makeCode({ lang: "tsx" }));
    const named = (name: string) => node.attributes.filter((a) => a.name === name);
    expect(named("data-width")).toHaveLength(1);
    expect(named("data-height")).toHaveLength(1);
    expect(named("data-width")[0]!.value).toBe("1920");
    expect(named("data-height")[0]!.value).toBe("1080");
  });
});
