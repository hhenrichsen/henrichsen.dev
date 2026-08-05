import { describe, it, expect } from "vitest";
import type { Code } from "mdast";
import { createFiddleNode } from "../src/remark-motion-canvas";
import { makeBlock } from "./helpers";

function makeCodeNode(overrides: Partial<Code> = {}): Code {
  return {
    type: "code",
    lang: "tsx",
    meta: null,
    value: "export default makeScene2D(function* () {});",
    ...overrides,
  };
}

describe("createFiddleNode", () => {
  it("creates a figure element with the fiddle activation marker", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    expect(node.type).toBe("mdxJsxFlowElement");
    expect(node.name).toBe("figure");
    expect(node.attributes.find((a) => a.name === "class")?.value).toBe(
      "fiddle-figure",
    );
    expect(node.attributes.find((a) => a.name === "data-fiddle")?.value).toBe(
      "true",
    );
  });

  it("sets data-scene-hash to the block hash", () => {
    const node = createFiddleNode(
      makeBlock({ hash: "deadbeef", kind: "fiddle" }),
      makeCodeNode(),
    );
    expect(node.attributes.find((a) => a.name === "data-scene-hash")?.value).toBe(
      "deadbeef",
    );
  });

  it("uses default 1920/1080 aspect ratio", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const style = node.attributes.find((a) => a.name === "style");
    expect(style?.value).toBe("--fiddle-ar: 1920 / 1080");
  });

  it("embeds the passed code node verbatim as the first static child", () => {
    const codeNode = makeCodeNode({ value: "const x = 1;" });
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), codeNode);
    const staticWrapper = node.children[0]!;
    if (staticWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(staticWrapper.children[0]).toBe(codeNode);
  });

  it("renders the preview as a real <button type=\"button\"> for keyboard activation", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const staticWrapper = node.children[0]!;
    if (staticWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const preview = staticWrapper.children[1]!;
    if (preview.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(preview.name).toBe("button");
    expect(preview.attributes.find((a) => a.name === "type")?.value).toBe("button");
    expect(preview.attributes.find((a) => a.name === "class")?.value).toBe(
      "fiddle-preview motion-canvas-container",
    );
  });

  it("omits the poster img when no poster is passed", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const staticWrapper = node.children[0]!;
    if (staticWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const preview = staticWrapper.children[1]!;
    if (preview.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(preview.children.some((c) => c.type === "mdxJsxFlowElement" && c.name === "img")).toBe(
      false,
    );
  });

  it("adds a poster img when a manifest entry is passed", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode(), {
      src: "/posters/abc.webp",
      width: 800,
      height: 600,
      durationFrames: 60,
      fps: 30,
      slides: [],
    });
    const staticWrapper = node.children[0]!;
    if (staticWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const preview = staticWrapper.children[1]!;
    if (preview.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const img = preview.children[0]!;
    if (img.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(img.name).toBe("img");
    expect(img.attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-poster fiddle-poster",
    );
    expect(img.attributes.find((a) => a.name === "src")?.value).toBe("/posters/abc.webp");
  });

  it("includes an activation hint in the preview", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const staticWrapper = node.children[0]!;
    if (staticWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const preview = staticWrapper.children[1]!;
    if (preview.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const hint = preview.children[preview.children.length - 1]!;
    if (hint.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(hint.attributes.find((a) => a.name === "class")?.value).toBe(
      "fiddle-activate-hint",
    );
  });

  it("includes figcaption when caption is set", () => {
    const node = createFiddleNode(
      makeBlock({ kind: "fiddle", caption: "Example" }),
      makeCodeNode(),
    );
    expect(node.children).toHaveLength(2);
    const figcaption = node.children[1]!;
    expect(figcaption.type).toBe("mdxJsxFlowElement");
    if (figcaption.type === "mdxJsxFlowElement") {
      expect(figcaption.name).toBe("figcaption");
      expect(figcaption.children[0]).toEqual({ type: "text", value: "Example" });
    }
  });

  it("omits figcaption when caption is not set", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    expect(node.children).toHaveLength(1);
  });
});
