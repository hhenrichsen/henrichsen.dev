import { describe, it, expect } from "vitest";
import { resolveLanguage } from "../src/languages";

describe("resolveLanguage", () => {
  it("resolves a known canonical name", () => {
    expect(resolveLanguage("typescript")).toEqual({ name: "TypeScript", color: "#3178c6" });
  });

  it("resolves a known alias to the same entry as its canonical name", () => {
    expect(resolveLanguage("ts")).toEqual(resolveLanguage("typescript"));
  });

  it("is case-insensitive", () => {
    expect(resolveLanguage("TypeScript")).toEqual(resolveLanguage("typescript"));
  });

  it("title-cases an unknown language and uses the default color", () => {
    expect(resolveLanguage("frobnicate")).toEqual({ name: "Frobnicate", color: "var(--red)" });
  });

  it("falls back to Text with the default color for no language", () => {
    expect(resolveLanguage(undefined)).toEqual({ name: "Text", color: "var(--red)" });
    expect(resolveLanguage(null)).toEqual({ name: "Text", color: "var(--red)" });
  });

  it("lightens a color that falls below the luminance floor", () => {
    // Ruby's Linguist color (#701516) is dark enough that the 0.4 floor should lighten it.
    const dark = resolveLanguage("ruby");
    expect(dark.color.toLowerCase()).not.toBe("#701516");
  });

  it("leaves a color already above the luminance floor untouched", () => {
    // TypeScript blue (#3178c6) is well above the 0.4 floor.
    expect(resolveLanguage("typescript").color).toBe("#3178c6");
  });
});

describe("resolveLanguage prototype safety", () => {
  it("treats __proto__ and constructor as unknown languages", () => {
    for (const lang of ["__proto__", "constructor", "hasOwnProperty"]) {
      const info = resolveLanguage(lang);
      expect(typeof info.name).toBe("string");
      expect(info.color).toBe("var(--red)");
    }
  });
});
