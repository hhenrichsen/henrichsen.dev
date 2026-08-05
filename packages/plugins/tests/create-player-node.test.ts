import { describe, it, expect } from "vitest";
import { createPlayerNode } from "../src/remark-motion-canvas";
import { makeBlock } from "./helpers";

describe("createPlayerNode", () => {
  it("creates a figure element", () => {
    const node = createPlayerNode(makeBlock());
    expect(node.type).toBe("mdxJsxFlowElement");
    expect(node.name).toBe("figure");
  });

  it("sets data-motion-canvas to the hash", () => {
    const node = createPlayerNode(makeBlock({ hash: "deadbeef" }));
    const attr = node.attributes.find((a) => a.name === "data-motion-canvas");
    expect(attr?.value).toBe("deadbeef");
  });

  it("uses default 1920/1080 aspect ratio", () => {
    const node = createPlayerNode(makeBlock());
    const style = node.attributes.find((a) => a.name === "style");
    expect(style?.value).toBe("--mc-ar: 1920 / 1080");
  });

  it("uses custom width/height for aspect ratio", () => {
    const node = createPlayerNode(makeBlock({ width: 800, height: 600 }));
    const style = node.attributes.find((a) => a.name === "style");
    expect(style?.value).toBe("--mc-ar: 800 / 600");
  });

  it("includes data-width and data-height when set", () => {
    const node = createPlayerNode(makeBlock({ width: 800, height: 600 }));
    expect(
      node.attributes.find((a) => a.name === "data-width")?.value,
    ).toBe("800");
    expect(
      node.attributes.find((a) => a.name === "data-height")?.value,
    ).toBe("600");
  });

  it("includes data-title when set", () => {
    const node = createPlayerNode(makeBlock({ title: "My Anim" }));
    expect(
      node.attributes.find((a) => a.name === "data-title")?.value,
    ).toBe("My Anim");
  });

  it("omits data-title when not set", () => {
    const node = createPlayerNode(makeBlock());
    expect(node.attributes.find((a) => a.name === "data-title")).toBeUndefined();
  });

  it("includes a play button as the first child", () => {
    const node = createPlayerNode(makeBlock());
    const button = node.children[0]!;
    expect(button.type).toBe("mdxJsxFlowElement");
    if (button.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(button.name).toBe("button");
    expect(button.attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-activate",
    );
    expect(button.attributes.find((a) => a.name === "type")?.value).toBe(
      "button",
    );
    expect(button.attributes.find((a) => a.name === "aria-label")?.value).toBe(
      "Play animation",
    );
    expect(button.children[0]).toEqual({ type: "text", value: "▶" });
  });

  it("includes figcaption child after the button when caption is set", () => {
    const node = createPlayerNode(makeBlock({ caption: "Example" }));
    expect(node.children).toHaveLength(2);
    const figcaption = node.children[1]!;
    expect(figcaption.type).toBe("mdxJsxFlowElement");
    if (figcaption.type === "mdxJsxFlowElement") {
      expect(figcaption.name).toBe("figcaption");
      expect(figcaption.children[0]).toEqual({
        type: "text",
        value: "Example",
      });
    }
  });

  it("only includes the button when caption is not set", () => {
    const node = createPlayerNode(makeBlock());
    expect(node.children).toHaveLength(1);
  });

  it("includes data-autoplay when autoplay is true", () => {
    const node = createPlayerNode(makeBlock({ autoplay: true }));
    expect(
      node.attributes.find((a) => a.name === "data-autoplay")?.value,
    ).toBe("true");
  });

  it("omits data-autoplay when autoplay is false", () => {
    const node = createPlayerNode(makeBlock({ autoplay: false }));
    expect(
      node.attributes.find((a) => a.name === "data-autoplay"),
    ).toBeUndefined();
  });

  it("omits the poster img when no poster is passed", () => {
    const node = createPlayerNode(makeBlock());
    expect(node.children.some((c) => c.type === "mdxJsxFlowElement" && c.name === "img")).toBe(
      false,
    );
  });

  it("adds a poster img after the button when a poster is passed", () => {
    const node = createPlayerNode(makeBlock({ caption: "Example" }), {
      src: "/posters/abc123-def456.png",
      width: 800,
      height: 600,
    });
    const img = node.children[1]!;
    expect(img.type).toBe("mdxJsxFlowElement");
    if (img.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(img.name).toBe("img");
    expect(img.attributes.find((a) => a.name === "class")?.value).toBe("mc-poster");
    expect(img.attributes.find((a) => a.name === "src")?.value).toBe(
      "/posters/abc123-def456.png",
    );
    expect(img.attributes.find((a) => a.name === "width")?.value).toBe("800");
    expect(img.attributes.find((a) => a.name === "height")?.value).toBe("600");
    expect(img.attributes.find((a) => a.name === "loading")?.value).toBe("lazy");
    expect(img.attributes.find((a) => a.name === "decoding")?.value).toBe("async");
    // figcaption still follows the poster img.
    expect(node.children[2]?.type).toBe("mdxJsxFlowElement");
  });

  it("uses the block title as poster alt text when set", () => {
    const withTitle = createPlayerNode(makeBlock({ title: "My Anim", caption: "A caption" }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
    });
    const imgWithTitle = withTitle.children[1]!;
    if (imgWithTitle.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(imgWithTitle.attributes.find((a) => a.name === "alt")?.value).toBe("My Anim");
  });

  it("falls back to the caption as poster alt text when there is no title", () => {
    const withCaption = createPlayerNode(makeBlock({ caption: "A caption" }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
    });
    const img = withCaption.children[1]!;
    if (img.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(img.attributes.find((a) => a.name === "alt")?.value).toBe("A caption");
  });

  it("uses an explicit empty (decorative) alt when neither title nor caption is set", () => {
    const withNeither = createPlayerNode(makeBlock(), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
    });
    const img = withNeither.children[1]!;
    if (img.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(img.attributes.find((a) => a.name === "alt")?.value).toBe("");
  });
});
