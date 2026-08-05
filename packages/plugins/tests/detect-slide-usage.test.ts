import { describe, it, expect } from "vitest";
import { detectSlideUsage } from "../src/remark-motion-canvas";

describe("detectSlideUsage", () => {
  it("detects a plain beginSlide() call", () => {
    expect(detectSlideUsage("yield* beginSlide('intro');")).toBe(true);
  });

  it("detects a beginSlide() call with whitespace before the parenthesis", () => {
    expect(detectSlideUsage("yield* beginSlide ('intro');")).toBe(true);
  });

  it("detects beginSlide() among other generator code", () => {
    const code = `
      export default makeScene2D(function* (view) {
        yield* rect().opacity(1, 0.3);
        yield* beginSlide('second');
        yield* rect().opacity(0, 0.3);
      });
    `;
    expect(detectSlideUsage(code)).toBe(true);
  });

  it("returns false when beginSlide is absent", () => {
    const code = `
      export default makeScene2D(function* (view) {
        yield* rect().opacity(1, 0.3);
      });
    `;
    expect(detectSlideUsage(code)).toBe(false);
  });

  it("ignores beginSlide mentioned in a line comment", () => {
    const code = `
      // call beginSlide(name) to pause here
      yield* rect().opacity(1, 0.3);
    `;
    expect(detectSlideUsage(code)).toBe(false);
  });

  it("ignores beginSlide mentioned in a block comment", () => {
    const code = `
      /* TODO: consider beginSlide('intro') once we have segments */
      yield* rect().opacity(1, 0.3);
    `;
    expect(detectSlideUsage(code)).toBe(false);
  });

  it("ignores beginSlide mentioned in a string literal", () => {
    const code = `const helpText = "call beginSlide('name') to pause";`;
    expect(detectSlideUsage(code)).toBe(false);
  });

  it("ignores beginSlide mentioned in a template literal", () => {
    const code = "const helpText = `use beginSlide('name') here`;";
    expect(detectSlideUsage(code)).toBe(false);
  });

  it("still detects a real call alongside an unrelated comment mentioning it", () => {
    const code = `
      // beginSlide is how you pause the animation
      yield* beginSlide('intro');
    `;
    expect(detectSlideUsage(code)).toBe(true);
  });
});
