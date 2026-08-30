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

function findAllByClass(
  node: { children: unknown[] },
  className: string,
): Array<{ attributes?: Array<{ name: string; value: string | null }>; children: unknown[] }> {
  const found: Array<{
    attributes?: Array<{ name: string; value: string | null }>;
    children: unknown[];
  }> = [];
  for (const child of node.children) {
    if (
      child &&
      typeof child === "object" &&
      "attributes" in child &&
      Array.isArray((child as { attributes: unknown[] }).attributes)
    ) {
      const el = child as {
        attributes: Array<{ name: string; value: string | null }>;
        children: unknown[];
      };
      if (el.attributes.some((a) => a.name === "class" && a.value === className)) {
        found.push(el);
      }
      found.push(...findAllByClass(el, className));
    }
  }
  return found;
}

function attr(
  el: { attributes?: Array<{ name: string; value: string | null }> },
  name: string,
): string | null | undefined {
  return el.attributes?.find((a) => a.name === name)?.value;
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
    expect(tag?.children[0]).toEqual({ type: "text", value: "TypeScript" });
    const title = findByClass(header!, "code-shell__title");
    expect(title?.children[0]).toEqual({ type: "text", value: "scenes/scale.tsx" });
    const copy = findByClass(header!, "fiddle-copy");
    expect(copy?.name).toBe("button");
    const run = findByClass(header!, "fiddle-run");
    expect(run?.attributes?.some((a) => a.name === "disabled")).toBe(false);
    const reset = findByClass(header!, "fiddle-reset");
    expect(reset?.attributes?.some((a) => a.name === "disabled")).toBe(true);
  });

  it("offers exactly one fullscreen chip, on the header, targeting the frame", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const header = findByClass(node, "code-shell__bar fiddle-frame__bar")!;
    const workspace = findByClass(header, "mc-frame__fullscreen")!;
    expect(attr(workspace, "data-fullscreen-target")).toBe(".fiddle-frame");
    expect(attr(workspace, "data-fullscreen-collapse")).toBeUndefined();
    expect(attr(workspace, "data-fullscreen-scope")).toBeUndefined();

    const pane = findByClass(node, "fiddle-pane fiddle-pane-animation")!;
    expect(findByClass(pane, "mc-frame__fullscreen")).toBeNull();
    expect(findByClass(node, "fiddle-pane-animation__header")).toBeNull();
  });

  it("makes each collapse chip a pane-visibility toggle, pressed by default", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const header = findByClass(node, "code-shell__bar fiddle-frame__bar")!;
    const chips = findAllByClass(header, "fiddle-collapse");
    expect(chips).toHaveLength(2);
    for (const chip of chips) {
      expect(attr(chip, "aria-pressed")).toBe("true");
    }
    expect(attr(chips[0], "data-collapse-target")).toBe("code");
    expect(attr(chips[0], "aria-label")).toBe("Show Code pane");
    expect(attr(chips[1], "data-collapse-target")).toBe("animation");
    expect(attr(chips[1], "aria-label")).toBe("Show Preview pane");
  });

  it("declares every bound the resize delegate needs on each resizer", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());

    const splitter = findByClass(node, "fiddle-resizer fiddle-divider")!;
    expect(attr(splitter, "aria-orientation")).toBe("vertical");
    expect(attr(splitter, "data-resize-var")).toBe("--fiddle-anim-width");
    expect(attr(splitter, "data-resize-owner")).toBe(".fiddle-split");
    expect(attr(splitter, "data-resize-measure")).toBe(".fiddle-pane-animation");
    expect(attr(splitter, "data-resize-space")).toBe(".fiddle-split");
    expect(attr(splitter, "data-resize-reserve")).toBe("--fiddle-code-min");
    expect(attr(splitter, "data-resize-min")).toBe("180");
    expect(attr(splitter, "data-resize-default")).toBe("296");

    const console_ = findByClass(node, "fiddle-resizer fiddle-console-divider")!;
    expect(attr(console_, "aria-orientation")).toBe("horizontal");
    expect(attr(console_, "data-resize-var")).toBe("--fiddle-console-height");
    expect(attr(console_, "data-resize-owner")).toBe(".fiddle-drawer");
    expect(attr(console_, "data-resize-measure")).toBe(".fiddle-drawer__body");
    expect(attr(console_, "data-resize-space")).toBe(".fiddle-frame");
    expect(attr(console_, "data-resize-reserve")).toBe("--fiddle-console-reserve");
    expect(attr(console_, "data-resize-min")).toBe("80");
    expect(attr(console_, "data-resize-default")).toBe("180");
  });

  // Without scripts the separator cannot move, so the static triple says so
  // and the delegate publishes the measured range once it can read one.
  it("ships the static aria triple pinned to the rendered default", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    for (const [className, fallback] of [
      ["fiddle-resizer fiddle-divider", "296"],
      ["fiddle-resizer fiddle-console-divider", "180"],
    ] as const) {
      const resizer = findByClass(node, className)!;
      expect(attr(resizer, "aria-valuemin")).toBe(fallback);
      expect(attr(resizer, "aria-valuemax")).toBe(fallback);
      expect(attr(resizer, "aria-valuenow")).toBe(fallback);
    }
  });

  it("ships the console divider inside the drawer, ahead of its header", () => {
    const node = createFiddleNode(makeBlock({ kind: "fiddle" }), makeCodeNode());
    const drawer = findByClass(node, "fiddle-drawer")!;
    const first = drawer.children[0] as { attributes: Array<{ name: string; value: string | null }> };
    expect(first.attributes.find((a) => a.name === "class")?.value).toBe(
      "fiddle-resizer fiddle-console-divider",
    );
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
