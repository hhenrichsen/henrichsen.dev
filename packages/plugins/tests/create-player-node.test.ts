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

  it("includes static player chrome as the first child (no manifest entry)", () => {
    const node = createPlayerNode(makeBlock());
    const controls = node.children[0]!;
    expect(controls.type).toBe("mdxJsxFlowElement");
    if (controls.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(controls.name).toBe("div");
    expect(controls.attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-controls",
    );
    expect(controls.attributes.find((a) => a.name === "data-mc-static")?.value).toBe(
      "true",
    );
    const playBtn = controls.children[0]!;
    if (playBtn.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(playBtn.name).toBe("button");
    expect(playBtn.attributes.find((a) => a.name === "aria-label")?.value).toBe(
      "Play",
    );
    expect(playBtn.children[0]).toEqual({ type: "text", value: "▶" });
    const time = controls.children[2]!;
    if (time.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(time.name).toBe("span");
    expect(time.children[0]).toEqual({ type: "text", value: "0:00 / 0:00" });
  });

  it("emits no .mc-activate overlay button", () => {
    const node = createPlayerNode(makeBlock());
    const hasActivate = node.children.some(
      (c) =>
        c.type === "mdxJsxFlowElement" &&
        c.attributes.some((a) => a.name === "class" && a.value?.includes("mc-activate")),
    );
    expect(hasActivate).toBe(false);
  });

  it("uses static slide chrome (prev/next + progress bar) for slide scenes", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }));
    const controls = node.children[0]!;
    if (controls.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const prevBtn = controls.children[0]!;
    if (prevBtn.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(prevBtn.name).toBe("button");
    expect(prevBtn.attributes.find((a) => a.name === "aria-label")?.value).toBe(
      "Previous slide",
    );
    expect(prevBtn.attributes.some((a) => a.name === "disabled")).toBe(true);
    const progressWrapper = controls.children[1]!;
    if (progressWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(progressWrapper.attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-progress-wrapper",
    );
  });

  it("includes figcaption child after the controls when caption is set", () => {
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

  it("only includes the controls when caption is not set", () => {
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

  it("adds a poster img before the controls when a poster is passed", () => {
    const node = createPlayerNode(makeBlock({ caption: "Example" }), {
      src: "/posters/abc123-def456.png",
      width: 800,
      height: 600,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    const img = node.children[0]!;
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
    // controls come next, figcaption still follows.
    expect(node.children[1]?.type).toBe("mdxJsxFlowElement");
    expect(node.children[2]?.type).toBe("mdxJsxFlowElement");
  });

  it("uses the block title as poster alt text when set", () => {
    const withTitle = createPlayerNode(makeBlock({ title: "My Anim", caption: "A caption" }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    const imgWithTitle = withTitle.children[0]!;
    if (imgWithTitle.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(imgWithTitle.attributes.find((a) => a.name === "alt")?.value).toBe("My Anim");
  });

  it("falls back to the caption as poster alt text when there is no title", () => {
    const withCaption = createPlayerNode(makeBlock({ caption: "A caption" }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    const img = withCaption.children[0]!;
    if (img.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(img.attributes.find((a) => a.name === "alt")?.value).toBe("A caption");
  });

  it("uses an explicit empty (decorative) alt when neither title nor caption is set", () => {
    const withNeither = createPlayerNode(makeBlock(), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    const img = withNeither.children[0]!;
    if (img.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(img.attributes.find((a) => a.name === "alt")?.value).toBe("");
  });

  it("uses manifest duration/fps to format the static time label", () => {
    const node = createPlayerNode(makeBlock(), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 150,
      fps: 30,
      slides: [],
    });
    const controls = node.children[1]!;
    if (controls.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const time = controls.children[2]!;
    if (time.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(time.children[0]).toEqual({ type: "text", value: "0:00 / 0:05" });
  });

  it("labels slide segments from manifest slides, with the first segment as Start", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [{ name: "Intro", time: 1 }, { name: "Outro", time: 2 }],
    });
    const controls = node.children[1]!;
    if (controls.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const progressWrapper = controls.children[1]!;
    if (progressWrapper.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const progressBar = progressWrapper.children[0]!;
    if (progressBar.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(progressBar.children).toHaveLength(3);
    const labelRow = progressWrapper.children[1]!;
    if (labelRow.type !== "mdxJsxFlowElement") throw new Error("expected element");
    const labels = labelRow.children.map((c) =>
      c.type === "mdxJsxFlowElement" && c.children[0]?.type === "text"
        ? c.children[0].value
        : null,
    );
    expect(labels).toEqual(["Start", "Intro", "Outro"]);
  });
});
