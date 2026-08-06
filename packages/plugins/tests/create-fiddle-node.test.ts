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

function findByClass(
  node: { children: unknown[] },
  className: string,
): { name?: string; attributes?: Array<{ name: string; value: string | null }>; children: unknown[] } | null {
  for (const child of node.children) {
    if (
      child &&
      typeof child === "object" &&
      "attributes" in child &&
      Array.isArray((child as { attributes: unknown[] }).attributes)
    ) {
      const el = child as {
        name?: string;
        attributes: Array<{ name: string; value: string | null }>;
        children: unknown[];
      };
      if (el.attributes.some((a) => a.name === "class" && a.value === className)) {
        return el;
      }
      const nested = findByClass(el, className);
      if (nested) return nested;
    }
  }
  return null;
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
    expect(style?.value).toBe("--fiddle-ar: 1920 / 1080; --fiddle-ar-decimal: 1.777778");
  });

  it("sets the decimal aspect ratio for a portrait scene", () => {
    const node = createFiddleNode(
      makeBlock({ kind: "fiddle", width: 1080, height: 1920 }),
      makeCodeNode(),
    );
    const style = node.attributes.find((a) => a.name === "style");
    expect(style?.value).toBe("--fiddle-ar: 1080 / 1920; --fiddle-ar-decimal: 0.562500");
  });

  it("renders one frame with a shared header, a split body, and an output drawer", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const frame = node.children[0]!;
    if (frame.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(frame.attributes.find((a) => a.name === "class")?.value).toBe("fiddle-frame");
    expect(frame.children).toHaveLength(3);
    const [header, split, drawer] = frame.children as [typeof frame, typeof frame, typeof frame];
    if (header.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(header.name).toBe("header");
    expect(header.attributes.find((a) => a.name === "class")?.value).toBe(
      "code-shell__bar fiddle-frame__bar",
    );
    if (split.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(split.attributes.find((a) => a.name === "class")?.value).toBe("fiddle-split");
    if (drawer.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(drawer.attributes.find((a) => a.name === "class")?.value).toBe("fiddle-drawer");
    expect(drawer.attributes.find((a) => a.name === "data-open")?.value).toBe("false");
    const label = findByClass(drawer, "fiddle-drawer__label");
    expect(label?.children[0]).toEqual({ type: "text", value: "OUTPUT · 0 LINES" });
    const body = findByClass(drawer, "fiddle-drawer__body");
    expect(body?.children).toHaveLength(0);
  });

  it("embeds the passed code node verbatim in the code pane", () => {
    const codeNode = makeCodeNode({ value: "const x = 1;" });
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), codeNode);
    const codePane = findByClass(node, "fiddle-pane fiddle-pane-code");
    expect(codePane?.children[0]).toBe(codeNode);
  });

  it("header carries the filename, language badge, and copy/run/reset buttons", () => {
    const node = createFiddleNode(
      makeBlock({ kind: "fiddle", title: "scenes/scale.tsx" }),
      makeCodeNode(),
    );
    const header = findByClass(node, "code-shell__bar fiddle-frame__bar");
    expect(header).not.toBeNull();
    const tag = findByClass(header!, "code-shell__tag");
    // Mockup 3a: the header names the language ("TYPESCRIPT"), not the fence
    // tag uppercased ("TSX") — code-shell's own language display name.
    expect(tag?.children[0]).toEqual({ type: "text", value: "TypeScript" });
    const title = findByClass(header!, "code-shell__title");
    expect(title?.children[0]).toEqual({ type: "text", value: "scenes/scale.tsx" });
    const copy = findByClass(header!, "fiddle-copy");
    expect(copy?.name).toBe("button");
    // Run is enabled from the start — it's a broad activation surface, not
    // just a post-activation control.
    const run = findByClass(header!, "fiddle-run");
    expect(run?.attributes?.some((a) => a.name === "disabled")).toBe(false);
    const reset = findByClass(header!, "fiddle-reset");
    expect(reset?.attributes?.some((a) => a.name === "disabled")).toBe(true);
  });

  it("falls back to fiddle.tsx when no fence title is set", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const title = findByClass(node, "code-shell__title");
    expect(title?.children[0]).toEqual({ type: "text", value: "fiddle.tsx" });
  });

  it("omits the poster img when no poster is passed", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const media = findByClass(node, "fiddle-canvas-media");
    expect(media?.children.some((c) => c && typeof c === "object" && "name" in c && c.name === "img")).toBe(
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
    const img = findByClass(node, "mc-poster fiddle-poster");
    expect(img?.name).toBe("img");
    expect(img?.attributes?.find((a) => a.name === "src")?.value).toBe("/posters/abc.webp");
  });

  it("renders static player controls in the animation pane", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode(), {
      src: "/posters/abc.webp",
      width: 800,
      height: 600,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    const controls = findByClass(node, "mc-controls");
    expect(controls).not.toBeNull();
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
