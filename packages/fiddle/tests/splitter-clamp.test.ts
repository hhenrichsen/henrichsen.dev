import { describe, it, expect } from "vitest";
import { clampPercent, keyToStep, percentFromPoint } from "../src/splitter";

describe("clampPercent", () => {
  it("passes through a value inside the range", () => {
    expect(clampPercent(50, 20, 80)).toBe(50);
  });

  it("clamps below the minimum", () => {
    expect(clampPercent(5, 20, 80)).toBe(20);
  });

  it("clamps above the maximum", () => {
    expect(clampPercent(95, 20, 80)).toBe(80);
  });

  it("clamps at the exact boundaries", () => {
    expect(clampPercent(20, 20, 80)).toBe(20);
    expect(clampPercent(80, 20, 80)).toBe(80);
  });
});

const RECT = { left: 100, top: 200, width: 400, height: 300 };

describe("percentFromPoint — row orientation", () => {
  it("reads the horizontal axis", () => {
    expect(percentFromPoint("row", { x: 300, y: 999 }, RECT, 50)).toBe(50);
  });

  it("ignores the vertical position entirely", () => {
    const atTop = percentFromPoint("row", { x: 300, y: 200 }, RECT, 50);
    const atBottom = percentFromPoint("row", { x: 300, y: 500 }, RECT, 50);
    expect(atTop).toBe(atBottom);
  });

  it("falls back when the rect has no width", () => {
    expect(percentFromPoint("row", { x: 300, y: 200 }, { ...RECT, width: 0 }, 42)).toBe(42);
  });
});

describe("percentFromPoint — column orientation", () => {
  it("reads the vertical axis", () => {
    expect(percentFromPoint("column", { x: 999, y: 350 }, RECT, 50)).toBe(50);
  });

  it("ignores the horizontal position entirely", () => {
    const atLeft = percentFromPoint("column", { x: 100, y: 350 }, RECT, 50);
    const atRight = percentFromPoint("column", { x: 400, y: 350 }, RECT, 50);
    expect(atLeft).toBe(atRight);
  });

  it("falls back when the rect has no height", () => {
    expect(percentFromPoint("column", { x: 300, y: 200 }, { ...RECT, height: 0 }, 42)).toBe(42);
  });
});

describe("keyToStep — row orientation", () => {
  it("ArrowLeft decreases", () => {
    expect(keyToStep("ArrowLeft", "row", 5)).toBe(-5);
  });

  it("ArrowRight increases", () => {
    expect(keyToStep("ArrowRight", "row", 5)).toBe(5);
  });

  it("ArrowUp/ArrowDown are not row nudge keys", () => {
    expect(keyToStep("ArrowUp", "row", 5)).toBeNull();
    expect(keyToStep("ArrowDown", "row", 5)).toBeNull();
  });
});

describe("keyToStep — column orientation", () => {
  it("ArrowUp decreases", () => {
    expect(keyToStep("ArrowUp", "column", 5)).toBe(-5);
  });

  it("ArrowDown increases", () => {
    expect(keyToStep("ArrowDown", "column", 5)).toBe(5);
  });

  it("ArrowLeft/ArrowRight are not column nudge keys", () => {
    expect(keyToStep("ArrowLeft", "column", 5)).toBeNull();
    expect(keyToStep("ArrowRight", "column", 5)).toBeNull();
  });
});
