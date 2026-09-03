import { describe, expect, it } from "vitest";
import { DENSITY_NAMES, densityFor, densityKey } from "../src/recipes/densities";
import { resolveRecipe, isMeasured, type RawRecipe } from "../src/recipes/model";

const CUP_ML = 236.5882365;

describe("densityKey", () => {
  it("lowercases, drops punctuation and collapses whitespace", () => {
    expect(densityKey("All-Purpose Flour")).toBe("all purpose flour");
    expect(densityKey("  Confectioners' sugar ")).toBe("confectioners sugar");
    expect(densityKey("Extra-Virgin Olive Oil")).toBe("extra virgin olive oil");
  });
});

describe("densityFor", () => {
  it("answers the names the table lists", () => {
    expect(densityFor("Water")).toBe(1);
    expect(densityFor("Whole milk")).toBe(1.03);
    expect(densityFor("All-purpose flour")).toBe(0.528);
    expect(densityFor("Bread flour")).toBe(0.537);
    expect(densityFor("Granulated sugar")).toBe(0.845);
    expect(densityFor("Unsalted butter")).toBe(0.959);
    expect(densityFor("Honey")).toBe(1.42);
  });

  it("distinguishes the salts, which differ by nearly a factor of two", () => {
    expect(densityFor("Table salt")).toBe(1.2);
    expect(densityFor("Diamond Crystal kosher salt")).toBe(0.568);
    expect(densityFor("Morton kosher salt")).toBe(0.974);
  });

  it("matches whole names only, so a near miss is a miss", () => {
    expect(densityFor("Almond flour")).toBeUndefined();
    expect(densityFor("Coconut milk")).toBeUndefined();
    expect(densityFor("Chicken stock")).toBeUndefined();
  });

  it("lists every name in the normalised form it is looked up by", () => {
    for (const name of DENSITY_NAMES) expect(densityKey(name)).toBe(name);
  });
});

function recipe(ingredients: RawRecipe["ingredients"]): RawRecipe {
  return {
    ingredients,
    steps: [{ id: "mix", do: "Mix.", uses: ingredients.map((i) => i.id) }],
  };
}

describe("the shared table inside a recipe", () => {
  it("crosses dimensions for an ingredient that authors no density", () => {
    const resolved = resolveRecipe(
      recipe([{ id: "flour", name: "Bread flour", customary: "2 cups" }]),
      "demo",
    );
    const quantity = resolved.ingredients[0]!.quantity;
    expect(isMeasured(quantity) && quantity.grams).toBeCloseTo(2 * CUP_ML * 0.537, 6);
  });

  it("lets the recipe's own density win", () => {
    const resolved = resolveRecipe(
      recipe([{ id: "flour", name: "Bread flour", customary: "1 cup", density: 0.6 }]),
      "demo",
    );
    const quantity = resolved.ingredients[0]!.quantity;
    expect(isMeasured(quantity) && quantity.grams).toBeCloseTo(CUP_ML * 0.6, 6);
  });

  it("does not turn something the author weighed into a cup reading", () => {
    // The table knows butter, but `grams:` alone still reads by mass — only an
    // authored `density:` says an ingredient is measured by volume.
    const table = resolveRecipe(
      recipe([{ id: "butter", name: "Unsalted butter", grams: 226 }]),
      "demo",
    );
    expect(table.ingredients[0]!.quantity).toMatchObject({ kind: "mass", customary: "8 oz" });

    const authored = resolveRecipe(
      recipe([{ id: "butter", name: "Unsalted butter", grams: 226, density: 0.959 }]),
      "demo",
    );
    expect(authored.ingredients[0]!.quantity).toMatchObject({ kind: "volume" });
  });

  it("still fails on a miss, and says the table exists", () => {
    expect(() =>
      resolveRecipe(recipe([{ id: "stock", name: "Chicken stock", customary: "2 cups" }]), "demo"),
    ).toThrow(
      /Add `grams:`, a `density:` in g\/ml, or an entry for it in src\/recipes\/densities\.ts\./,
    );
  });
});
