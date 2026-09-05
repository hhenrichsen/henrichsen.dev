import { describe, it, expect } from "vitest";
import {
  generateColorsModule,
  generateColorConfigModule,
  wrapWithMissingKeyGuard,
} from "../src/vite-motion-canvas";
import { SITE_COLORS } from "./helpers";

describe("generateColorsModule", () => {
  it("includes all site colors as defaults", () => {
    const code = generateColorsModule(SITE_COLORS);
    for (const color of SITE_COLORS) {
      expect(code).toContain(`"${color.name}": "${color.fallback}"`);
    }
  });

  it("imports from @canvas-commons/core", () => {
    const code = generateColorsModule(SITE_COLORS);
    expect(code).toContain("@canvas-commons/core");
    expect(code).toContain("Color");
    expect(code).toContain("createSignal");
    expect(code).toContain("useScene");
  });

  it("exports getColors and getStaticColors", () => {
    const code = generateColorsModule(SITE_COLORS);
    expect(code).toContain("export function getColors()");
    expect(code).toContain("export function getStaticColors()");
  });

  it("includes color config array", () => {
    const code = generateColorsModule(SITE_COLORS);
    expect(code).toContain("export const colorConfig");
    for (const color of SITE_COLORS) {
      expect(code).toContain(`{ name: "${color.name}", fallback: "${color.fallback}" }`);
    }
  });

  it("embeds the missing-key guard so getColors() output throws on unknown keys", () => {
    const code = generateColorsModule(SITE_COLORS);
    expect(code).toContain("wrapWithMissingKeyGuard");
    expect(code).toContain("return wrapWithMissingKeyGuard(colors);");
  });
});

describe("wrapWithMissingKeyGuard", () => {
  it("passes through known keys", () => {
    const guarded = wrapWithMissingKeyGuard({ "--text": "#cdd6f4" });
    expect(guarded["--text"]).toBe("#cdd6f4");
  });

  it("throws a descriptive error naming the missing key and available keys", () => {
    const guarded = wrapWithMissingKeyGuard({
      "--text": "#cdd6f4",
      "--surface": "#313244",
    });
    expect(() => guarded["--not-a-real-color"]).toThrow(
      'Unknown color "--not-a-real-color". Available colors: --text, --surface',
    );
  });
});

describe("generateColorConfigModule", () => {
  it("exports defaultColors and colorConfig", () => {
    const code = generateColorConfigModule(SITE_COLORS);
    expect(code).toContain("export const defaultColors");
    expect(code).toContain("export const colorConfig");
  });

  it("includes all colors", () => {
    const code = generateColorConfigModule(SITE_COLORS);
    for (const color of SITE_COLORS) {
      expect(code).toContain(`"${color.name}": "${color.fallback}"`);
    }
  });

  it("does not import from @canvas-commons/core", () => {
    const code = generateColorConfigModule(SITE_COLORS);
    expect(code).not.toContain("@canvas-commons/core");
  });
});
