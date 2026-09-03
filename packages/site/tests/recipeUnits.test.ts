import { describe, expect, it } from "vitest";
import {
  RecipeError,
  UNITS,
  formatCount,
  formatCustomary,
  formatGrams,
  formatMilliliters,
  parseCustomary,
  snapCustomary,
  toBase,
} from "../src/recipes/units";

describe("parseCustomary", () => {
  it("reads whole numbers, decimals, fractions and vulgar glyphs", () => {
    expect(parseCustomary("2 cups", "x")).toEqual({ value: 2, unit: "cup" });
    expect(parseCustomary("1.5 tbsp", "x")).toEqual({ value: 1.5, unit: "tbsp" });
    expect(parseCustomary("1 1/2 cups", "x")).toEqual({ value: 1.5, unit: "cup" });
    expect(parseCustomary("1½ cups", "x")).toEqual({ value: 1.5, unit: "cup" });
    expect(parseCustomary("½ tsp", "x")).toEqual({ value: 0.5, unit: "tsp" });
  });

  it("accepts the spelled-out and abbreviated names for a unit", () => {
    for (const text of ["8 oz", "8 ounces", "8 ounce"]) {
      expect(parseCustomary(text, "x").unit).toBe("oz");
    }
    expect(parseCustomary("2 fl oz", "x").unit).toBe("fl oz");
    expect(parseCustomary("2 tablespoons.", "x").unit).toBe("tbsp");
  });

  it("names the unit it could not read", () => {
    expect(() => parseCustomary("2 smidgens", "flour")).toThrow(/flour.*unknown unit "smidgens"/);
    expect(() => parseCustomary("a pinch", "salt")).toThrow(/salt.*no quantity/);
  });
});

describe("unit tables", () => {
  it("converts both directions across the mass table", () => {
    expect(toBase({ value: 1, unit: "lb" })).toBeCloseTo(453.59237, 6);
    expect(toBase({ value: 16, unit: "oz" })).toBeCloseTo(453.59237, 6);
    expect(toBase({ value: 1, unit: "kg" })).toBe(1000);
    expect(453.59237 / UNITS.oz.base).toBeCloseTo(16, 9);
  });

  it("converts both directions across the volume table", () => {
    expect(toBase({ value: 1, unit: "cup" })).toBeCloseTo(236.5882365, 6);
    expect(toBase({ value: 3, unit: "tsp" })).toBeCloseTo(UNITS.tbsp.base, 9);
    expect(toBase({ value: 16, unit: "tbsp" })).toBeCloseTo(UNITS.cup.base, 6);
    expect(toBase({ value: 2, unit: "cup" })).toBeCloseTo(UNITS.pint.base, 6);
    expect(toBase({ value: 1, unit: "l" })).toBe(1000);
  });
});

describe("snapCustomary", () => {
  it("climbs the volume ladder by size", () => {
    expect(snapCustomary(UNITS.cup.base, "volume").unit).toBe("cup");
    expect(snapCustomary(UNITS.cup.base / 4, "volume").unit).toBe("cup");
    expect(snapCustomary(UNITS.tbsp.base * 2, "volume").unit).toBe("tbsp");
    expect(snapCustomary(UNITS.tsp.base, "volume").unit).toBe("tsp");
  });

  it("offers thirds as well as quarters at the cup rung", () => {
    expect(formatCustomary(UNITS.cup.base * 0.3, "volume")).toBe("⅓ cup");
    expect(formatCustomary(UNITS.cup.base * 0.27, "volume")).toBe("¼ cup");
    expect(formatCustomary(UNITS.cup.base * 1.65, "volume")).toBe("1⅔ cups");
  });

  it("snaps tablespoons to halves and teaspoons to eighths", () => {
    expect(formatCustomary(UNITS.tbsp.base * 3.7, "volume")).toBe("3½ tbsp");
    expect(formatCustomary(UNITS.tsp.base * 0.6, "volume")).toBe("⅝ tsp");
    expect(formatCustomary(UNITS.tsp.base * 0.13, "volume")).toBe("⅛ tsp");
  });

  it("never rounds a real quantity away to nothing", () => {
    expect(formatCustomary(0.01, "volume")).toBe("⅛ tsp");
    expect(formatCustomary(0.01, "mass")).toBe("¼ oz");
  });

  it("snaps mass to quarter pounds and quarter ounces", () => {
    expect(formatCustomary(240, "mass")).toBe("8½ oz");
    expect(formatCustomary(UNITS.lb.base * 2.1, "mass")).toBe("2 lb");
    expect(formatCustomary(UNITS.lb.base * 2.3, "mass")).toBe("2¼ lb");
  });

  it("pluralises only the unit that takes an s", () => {
    expect(formatCustomary(UNITS.cup.base, "volume")).toBe("1 cup");
    expect(formatCustomary(UNITS.cup.base * 2, "volume")).toBe("2 cups");
    expect(formatCustomary(UNITS.cup.base / 2, "volume")).toBe("½ cup");
    expect(formatCustomary(UNITS.tbsp.base * 2, "volume")).toBe("2 tbsp");
  });
});

describe("formatCount", () => {
  it("counts whole things and pluralises past one", () => {
    expect(formatCount(1, "box")).toBe("1 box");
    expect(formatCount(2, "box")).toBe("2 boxes");
    expect(formatCount(3, "egg")).toBe("3 eggs");
  });

  it("snaps a scaled count to halves, thirds and quarters", () => {
    expect(formatCount(0.5, "box")).toBe("½ box");
    expect(formatCount(1.5, "box")).toBe("1½ boxes");
    expect(formatCount(1 / 3, "can")).toBe("⅓ can");
    expect(formatCount(2.25, "clove")).toBe("2¼ cloves");
    expect(formatCount(0.34, "box")).toBe("⅓ box");
  });

  it("never counts a real thing down to nothing", () => {
    expect(formatCount(0.02, "sprig")).toBe("¼ sprig");
  });

  it("handles the regular plurals a kitchen unit actually takes", () => {
    expect(formatCount(2, "box")).toBe("2 boxes");
    expect(formatCount(2, "dash")).toBe("2 dashes");
    expect(formatCount(2, "pinch")).toBe("2 pinches");
    expect(formatCount(2, "body")).toBe("2 bodies");
    expect(formatCount(2, "can")).toBe("2 cans");
  });

  it("takes an irregular plural from the author", () => {
    expect(formatCount(2, "leaf", "leaves")).toBe("2 leaves");
    expect(formatCount(1, "leaf", "leaves")).toBe("1 leaf");
  });
});

describe("metric formatting", () => {
  it("rounds by magnitude and climbs past a thousand", () => {
    expect(formatGrams(240)).toBe("240 g");
    expect(formatGrams(5.914)).toBe("5.9 g");
    expect(formatGrams(1250)).toBe("1.25 kg");
    expect(formatMilliliters(237.9)).toBe("238 ml");
    expect(formatMilliliters(1500)).toBe("1.5 l");
  });
});

describe("RecipeError", () => {
  it("is thrown by name so callers can tell it from a bug", () => {
    expect(() => parseCustomary("2 smidgens", "x")).toThrow(RecipeError);
  });
});
