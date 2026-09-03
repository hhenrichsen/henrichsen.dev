import { describe, expect, it } from "vitest";
import {
  MAX_RENDER_PIXELS,
  MAX_RESOLUTION_SCALE,
  computeResolutionScale,
} from "../src/motion-canvas/render-scale";

const HD = { width: 1920, height: 1080 };

describe("computeResolutionScale", () => {
  it("keeps the scene resolution when the display asks for fewer pixels", () => {
    expect(computeResolutionScale(HD, 800, 1)).toBe(1);
    expect(computeResolutionScale(HD, 800, 2)).toBe(1);
  });

  it("matches the device pixels of a box wider than the scene", () => {
    expect(computeResolutionScale(HD, 1512, 2)).toBeCloseTo(3024 / 1920);
    expect(computeResolutionScale(HD, 2560, 1)).toBeCloseTo(2560 / 1920);
  });

  it("caps the scale so a hi-DPR 4K screen cannot explode the buffers", () => {
    expect(computeResolutionScale(HD, 3840, 3)).toBe(MAX_RESOLUTION_SCALE);
  });

  it("caps the total rendered pixels below the scale cap", () => {
    const scene = { width: 2560, height: 1440 };
    const scale = computeResolutionScale(scene, 2560, 3);
    expect(scale).toBeLessThan(MAX_RESOLUTION_SCALE);
    expect(scale * scale * scene.width * scene.height).toBeCloseTo(
      MAX_RENDER_PIXELS,
    );
  });

  it("never renders below the scene resolution", () => {
    expect(computeResolutionScale({ width: 7680, height: 4320 }, 100, 1)).toBe(1);
  });

  it("falls back to 1 on a box or ratio it cannot measure", () => {
    expect(computeResolutionScale(HD, 0, 2)).toBe(1);
    expect(computeResolutionScale(HD, Number.NaN, 2)).toBe(1);
    expect(computeResolutionScale(HD, 1512, 0)).toBe(1);
    expect(computeResolutionScale({ width: 0, height: 0 }, 1512, 2)).toBe(1);
  });
});
