import { describe, it, expect, beforeEach } from "vitest";
import {
  generateRegistryModule,
  registerMotionCanvasBlocks,
  clearRegistry,
} from "../src/vite-motion-canvas";
import { makeBlock } from "./helpers";

describe("generateRegistryModule", () => {
  beforeEach(() => {
    clearRegistry();
  });

  it("generates empty registry when no blocks registered", () => {
    const code = generateRegistryModule();
    expect(code).toContain("new Map()");
    expect(code).toContain("return null");
    expect(code).toContain("animations.has(hash)");
    expect(code).toContain("Array.from(animations.keys())");
  });

  // Both branches have to hand the site the same module shape: `animations`
  // is module-private in one and exported in the other only if they drift.
  it("keeps `animations` module-private in both branches", () => {
    expect(generateRegistryModule([])).toContain("const animations = new Map()");
    expect(generateRegistryModule([])).not.toContain("export const animations");
    const populated = generateRegistryModule([makeBlock({ hash: "hash1" })]);
    expect(populated).toContain("const animations = new Map(");
    expect(populated).not.toContain("export const animations");
  });

  it("exports the same four functions from both branches", () => {
    const names = (code: string) =>
      [...code.matchAll(/export (?:async )?function (\w+)/g)].map((m) => m[1]).sort();
    expect(names(generateRegistryModule([]))).toEqual(
      names(generateRegistryModule([makeBlock({ hash: "hash1" })])),
    );
  });

  it("generates registry with a single block", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "hash1", title: "Demo" })]);
    const code = generateRegistryModule();
    expect(code).toContain('"hash1"');
    expect(code).toContain("virtual:motion-canvas-scene/hash1");
    expect(code).toContain('"Demo"');
  });

  it("generates registry with multiple blocks", () => {
    registerMotionCanvasBlocks([
      makeBlock({ hash: "h1", title: "First" }),
      makeBlock({ hash: "h2", title: "Second" }),
    ]);
    const code = generateRegistryModule();
    expect(code).toContain('"h1"');
    expect(code).toContain('"h2"');
    expect(code).toContain('"First"');
    expect(code).toContain('"Second"');
  });

  it("includes autoplay, width, height in entries", () => {
    registerMotionCanvasBlocks([
      makeBlock({
        hash: "h1",
        autoplay: true,
        width: 800,
        height: 600,
      }),
    ]);
    const code = generateRegistryModule();
    expect(code).toContain("autoplay: true");
    expect(code).toContain("width: 800");
    expect(code).toContain("height: 600");
  });

  it("defaults autoplay to false and dimensions to 0", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1" })]);
    const code = generateRegistryModule();
    expect(code).toContain("autoplay: false");
    expect(code).toContain("width: 0");
    expect(code).toContain("height: 0");
  });

  it("includes hasSlides in entries", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1", hasSlides: true })]);
    const code = generateRegistryModule();
    expect(code).toContain("hasSlides: true");
  });

  it("defaults hasSlides to false", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1" })]);
    const code = generateRegistryModule();
    expect(code).toContain("hasSlides: false");
  });

  it("threads hasSlides through the getAnimation entry object", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1", hasSlides: true })]);
    const code = generateRegistryModule();
    expect(code).toContain("hasSlides: entry.hasSlides");
  });

  it("defaults kind to motion-canvas", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1" })]);
    const code = generateRegistryModule();
    expect(code).toContain('kind: "motion-canvas"');
  });

  it("includes a loadSource entry for fiddle-kind blocks", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1", kind: "fiddle" })]);
    const code = generateRegistryModule();
    expect(code).toContain('kind: "fiddle"');
    expect(code).toContain('loadSource: () => import("virtual:fiddle-source/h1")');
  });

  it("omits a per-entry loadSource for motion-canvas-kind blocks", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1" })]);
    const code = generateRegistryModule();
    expect(code).not.toContain('loadSource: () => import("virtual:fiddle-source/h1")');
  });

  it("exposes getFiddleSource", () => {
    registerMotionCanvasBlocks([makeBlock({ hash: "h1", kind: "fiddle" })]);
    const code = generateRegistryModule();
    expect(code).toContain("export async function getFiddleSource(hash)");
  });
});
