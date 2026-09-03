import { describe, it, expect } from "vitest";
import { createPlayerNode, playerShape } from "../src/remark-motion-canvas";
import { makeBlock } from "./helpers";

const CAPTION = 'a "quoted" & <caption>';

interface JsxLike {
  type?: string;
  name?: string;
  attributes: Array<{ name: string; value: string | null }>;
  children: unknown[];
}

function asJsx(node: unknown): JsxLike {
  if (!node || typeof node !== "object" || !("attributes" in node)) {
    throw new Error("expected an mdxJsxFlowElement");
  }
  return node as JsxLike;
}

function findByClass(node: { children: unknown[] }, className: string): JsxLike | null {
  for (const child of node.children) {
    if (child && typeof child === "object" && "attributes" in child) {
      const el = asJsx(child);
      if (el.attributes.some((a) => a.name === "class" && a.value === className)) {
        return el;
      }
      const nested = findByClass(el, className);
      if (nested) return nested;
    }
  }
  return null;
}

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
    expect(style?.value).toBe("--mc-ar: 1920 / 1080; --mc-ar-decimal: 1.777778");
  });

  it("uses custom width/height for aspect ratio", () => {
    const node = createPlayerNode(makeBlock({ width: 800, height: 600 }));
    const style = node.attributes.find((a) => a.name === "style");
    expect(style?.value).toBe("--mc-ar: 800 / 600; --mc-ar-decimal: 1.333333");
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

  it("emits a mc-frame of just a media body and a control bar — no header", () => {
    const node = createPlayerNode(makeBlock({ title: "Sharding" }));
    const frame = node.children[0]!;
    if (frame.type !== "mdxJsxFlowElement") throw new Error("expected element");
    expect(frame.attributes.find((a) => a.name === "class")?.value).toBe("mc-frame");
    expect(findByClass(frame, "mc-body")).not.toBeNull();
    expect(findByClass(frame, "mc-controlbar")).not.toBeNull();
    expect(findByClass(frame, "mc-frame__header")).toBeNull();
    expect(findByClass(frame, "mc-frame__label")).toBeNull();
    expect(findByClass(frame, "mc-frame__dot")).toBeNull();
  });

  it("puts the fullscreen control in the control bar, after the controls row", () => {
    const node = createPlayerNode(makeBlock());
    const frame = asJsx(node.children[0]);
    const bar = findByClass(frame, "mc-controlbar")!;
    expect(bar.children).toHaveLength(2);
    expect(asJsx(bar.children[0]).attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-controls",
    );
    const button = asJsx(bar.children[1]);
    expect(button.name).toBe("button");
    expect(button.attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-ctrl-btn mc-frame__fullscreen",
    );
    expect(button.attributes.find((a) => a.name === "aria-pressed")?.value).toBe("false");
    expect(button.attributes.find((a) => a.name === "aria-label")?.value).toBe("Fullscreen");
  });

  it("gives a slideshow the same headerless frame and control-bar fullscreen", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }));
    const frame = asJsx(node.children[0]);
    expect(findByClass(frame, "mc-frame__header")).toBeNull();
    const bar = findByClass(frame, "mc-controlbar")!;
    expect(asJsx(bar.children[1]).attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-ctrl-btn mc-frame__fullscreen",
    );
  });

  it("includes static player chrome inside the frame body (no manifest entry)", () => {
    const node = createPlayerNode(makeBlock());
    const frame = asJsx(node.children[0]);
    const controls = findByClass(frame, "mc-controls")!;
    expect(controls.attributes.find((a) => a.name === "data-mc-static")?.value).toBe(
      "true",
    );
    const playBtn = asJsx(controls.children[0]);
    expect(playBtn.name).toBe("button");
    expect(playBtn.attributes.find((a) => a.name === "aria-label")?.value).toBe(
      "Play",
    );
    expect(playBtn.children[0]).toEqual({ type: "text", value: "▶" });
    const time = asJsx(controls.children[2]);
    expect(time.name).toBe("span");
    expect(time.children[0]).toEqual({ type: "text", value: "0:00 / 0:00" });
  });

  it("counts a slide scene's beginSlide waits onto the figure from the manifest", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [
        { name: "Intro", time: 1 },
        { name: "Outro", time: 2 },
      ],
    });
    expect(node.attributes.find((a) => a.name === "data-mc-steps")?.value).toBe("2");
  });

  it("leaves data-mc-steps off a scene with no slides and off an unrendered one", () => {
    const player = createPlayerNode(makeBlock(), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    expect(player.attributes.some((a) => a.name === "data-mc-steps")).toBe(false);
    const unrendered = createPlayerNode(makeBlock({ hasSlides: true }));
    expect(unrendered.attributes.some((a) => a.name === "data-mc-steps")).toBe(false);
  });

  it("closes both control rows with restart and speed, which the overlay reveals", () => {
    for (const block of [makeBlock(), makeBlock({ hasSlides: true })]) {
      const controls = findByClass(createPlayerNode(block), "mc-controls")!;
      const extras = controls.children.slice(-2).map((child) => {
        const el = asJsx(child);
        return [
          el.attributes.find((a) => a.name === "class")?.value,
          el.attributes.find((a) => a.name === "aria-label")?.value,
        ];
      });
      expect(extras).toEqual([
        ["mc-ctrl-btn mc-ctrl-extra mc-restart-btn", "Restart"],
        ["mc-ctrl-btn mc-ctrl-extra mc-speed-btn", "Playback speed"],
      ]);
    }
  });

  it("emits no .mc-activate overlay button", () => {
    const node = createPlayerNode(makeBlock());
    const hasActivate = findByClass(node, "mc-activate");
    expect(hasActivate).toBeNull();
  });

  it("uses static slide chrome (prev/next + progress bar) for slide scenes", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }));
    const frame = asJsx(node.children[0]);
    const controls = findByClass(frame, "mc-controls")!;
    const prevBtn = asJsx(controls.children[0]);
    expect(prevBtn.name).toBe("button");
    expect(prevBtn.attributes.find((a) => a.name === "aria-label")?.value).toBe(
      "Previous slide",
    );
    expect(prevBtn.attributes.some((a) => a.name === "disabled")).toBe(true);
    const progressWrapper = asJsx(controls.children[1]);
    expect(progressWrapper.attributes.find((a) => a.name === "class")?.value).toBe(
      "mc-progress-wrapper",
    );
  });

  it("includes a time readout after next in static slide chrome", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }));
    const frame = asJsx(node.children[0]);
    const controls = findByClass(frame, "mc-controls")!;
    const time = asJsx(controls.children[3]);
    expect(time.attributes.find((a) => a.name === "class")?.value).toBe("mc-time");
    expect(time.children[0]).toEqual({ type: "text", value: "0:00 / 0:00" });
  });

  it("includes figcaption as a sibling of the frame, after it, when caption is set", () => {
    const node = createPlayerNode(makeBlock({ caption: "Example" }));
    expect(node.children).toHaveLength(2);
    const figcaption = node.children[1]!;
    expect(figcaption.type).toBe("mdxJsxFlowElement");
    if (figcaption.type === "mdxJsxFlowElement") {
      expect(figcaption.name).toBe("figcaption");
      expect(figcaption.attributes.find((a) => a.name === "class")?.value).toBe(
        "mc-caption",
      );
      expect(figcaption.children[0]).toEqual({
        type: "text",
        value: "Example",
      });
    }
  });

  it("only includes the frame when caption is not set", () => {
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
    expect(findByClass(node, "mc-poster")).toBeNull();
  });

  it("adds a poster img inside the letterboxed media box when a poster is passed", () => {
    const node = createPlayerNode(makeBlock({ caption: "Example" }), {
      src: "/posters/abc123-def456.png",
      width: 800,
      height: 600,
      durationFrames: 90,
      fps: 30,
      slides: [],
    });
    const img = findByClass(node, "mc-poster")!;
    expect(img.name).toBe("img");
    expect(img.attributes.find((a) => a.name === "src")?.value).toBe(
      "/posters/abc123-def456.png",
    );
    expect(img.attributes.find((a) => a.name === "width")?.value).toBe("800");
    expect(img.attributes.find((a) => a.name === "height")?.value).toBe("600");
    expect(img.attributes.find((a) => a.name === "loading")?.value).toBe("lazy");
    expect(img.attributes.find((a) => a.name === "decoding")?.value).toBe("async");
    expect(node.children[0]?.type).toBe("mdxJsxFlowElement");
    expect(node.children[1]?.type).toBe("mdxJsxFlowElement");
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
    const img = findByClass(withTitle, "mc-poster")!;
    expect(img.attributes.find((a) => a.name === "alt")?.value).toBe("My Anim");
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
    const img = findByClass(withCaption, "mc-poster")!;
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
    const img = findByClass(withNeither, "mc-poster")!;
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
    const controls = findByClass(node, "mc-controls")!;
    const time = asJsx(controls.children[2]);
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
    const controls = findByClass(node, "mc-controls")!;
    const progressWrapper = asJsx(controls.children[1]);
    const progressBar = asJsx(progressWrapper.children[0]);
    expect(progressBar.children).toHaveLength(3);
    const labelRow = asJsx(progressWrapper.children[1]);
    const labels = labelRow.children.map((c) => {
      const el = asJsx(c);
      return el.children[0] && (el.children[0] as { type: string }).type === "text"
        ? (el.children[0] as { value: string }).value
        : null;
    });
    expect(labels).toEqual(["Start", "Intro", "Outro"]);
  });

  it("sizes slide segments proportionally to their duration via inline flex", () => {
    const node = createPlayerNode(makeBlock({ hasSlides: true }), {
      src: "/posters/x.png",
      width: 100,
      height: 100,
      durationFrames: 90,
      fps: 30,
      slides: [{ name: "Intro", time: 1 }, { name: "Outro", time: 2 }],
    });
    const controls = findByClass(node, "mc-controls")!;
    const progressWrapper = asJsx(controls.children[1]);
    const progressBar = asJsx(progressWrapper.children[0]);
    const first = asJsx(progressBar.children[0]);
    expect(first.attributes.find((a) => a.name === "style")?.value).toBe("flex: 30 1 0");
  });
});

describe("playerShape", () => {
  interface Shaped {
    type: string;
    value?: string;
    data?: { hName: string; hProperties?: Record<string, unknown> };
    children?: Shaped[];
  }

  function find(node: Shaped, className: string): Shaped | undefined {
    const classes = node.data?.hProperties?.className;
    if (Array.isArray(classes) && classes.includes(className)) return node;
    for (const child of node.children ?? []) {
      const found = find(child, className);
      if (found) return found;
    }
    return undefined;
  }

  const shaped = playerShape(
    createPlayerNode(makeBlock({ caption: CAPTION }), {
      src: "/posters/x.webp",
      width: 1920,
      height: 1080,
      durationFrames: 90,
      fps: 30,
      slides: [],
    }),
  ) as Shaped;

  // The `.md` figure has to reach rehype as elements, not as a raw blob:
  // Astro runs rehype-raw after the site's own rehype plugins, so a
  // serialized figure is invisible to the numbering pass that builds the
  // shared caption line.
  it("shapes the figure and its caption as elements a rehype pass can walk", () => {
    expect(shaped.type).toBe("shaped");
    expect(shaped.data?.hName).toBe("figure");
    expect(shaped.data?.hProperties?.className).toEqual(["mc-figure"]);
    expect(shaped.data?.hProperties?.["data-caption"]).toBe(CAPTION);

    const caption = find(shaped, "mc-caption");
    expect(caption?.data?.hName).toBe("figcaption");
    expect(caption?.children?.[0]).toEqual({ type: "text", value: CAPTION });
  });

  it("keeps the poster and the control chrome", () => {
    const poster = find(shaped, "mc-poster");
    expect(poster?.data?.hName).toBe("img");
    expect(poster?.data?.hProperties?.src).toBe("/posters/x.webp");
    expect(find(shaped, "mc-play-btn")?.data?.hName).toBe("button");
  });
});
