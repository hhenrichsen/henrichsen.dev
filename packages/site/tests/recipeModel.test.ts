import { describe, expect, it } from "vitest";
import { RecipeError } from "../src/recipes/units";
import {
  isMeasured,
  resolvePart,
  resolveQuantity,
  resolveRecipe,
  type Quantity,
  type RawRecipe,
} from "../src/recipes/model";

const CUP_ML = 236.5882365;

/** A quantity's metric reading, or undefined when it has none to give. */
const metric = (quantity?: Quantity) =>
  quantity && isMeasured(quantity) ? quantity.metric : undefined;

/** A quantity's leading reading, whatever kind it is. */
const customary = (quantity?: Quantity) =>
  quantity && quantity.kind !== "free" ? quantity.customary : undefined;

describe("resolvePart and resolveQuantity", () => {
  it("computes customary from grams by mass when nothing bridges dimensions", () => {
    const quantity = resolvePart({ grams: 240 }, "flour");
    expect(quantity.kind).toBe("mass");
    expect(quantity.customary).toBe("8½ oz");
    expect(quantity.metric).toBe("240 g");
    expect(quantity.milliliters).toBeUndefined();
  });

  it("computes grams from a customary mass", () => {
    const quantity = resolvePart({ customary: "4 oz" }, "sugar");
    expect(quantity.grams).toBeCloseTo(113.398, 3);
    expect(quantity.metric).toBe("113 g");
  });

  it("crosses dimensions from grams when a density is authored", () => {
    const quantity = resolvePart({ grams: 245, density: 1.03 }, "milk");
    expect(quantity.kind).toBe("volume");
    expect(quantity.milliliters).toBeCloseTo(237.86, 2);
    expect(quantity.customary).toBe("1 cup");
    expect(quantity.metric).toBe("245 g");
  });

  it("crosses dimensions from a customary volume when a density is authored", () => {
    const quantity = resolvePart({ customary: "1 cup", density: 0.53 }, "flour");
    expect(quantity.grams).toBeCloseTo(CUP_ML * 0.53, 6);
    expect(quantity.milliliters).toBeCloseTo(CUP_ML, 6);
  });

  it("refuses to guess a density", () => {
    expect(() => resolveQuantity({ customary: "1 cup" }, "buttermilk")).toThrow(
      /buttermilk: "1 cup" is a volume, so grams cannot be derived\. Add `grams:`, a `density:` in g\/ml, or an entry for it in src\/recipes\/densities\.ts\./,
    );
  });

  it("refuses a quantity with none of the three forms", () => {
    expect(() => resolveQuantity({}, "salt")).toThrow(
      /salt: needs `grams:`, `customary:` or `amount:`\./,
    );
  });

  it("carries an `amount:` through as written, with nothing to convert", () => {
    const quantity = resolveQuantity({ amount: "to taste" }, "salt");
    expect(quantity).toEqual({ kind: "free", text: "to taste" });
    expect(isMeasured(quantity)).toBe(false);
  });

  it("refuses an `amount:` that also carries a measurement", () => {
    expect(() => resolveQuantity({ amount: "a splash", grams: 5 }, "vinegar")).toThrow(
      /`amount:` is the form for what cannot be measured/,
    );
  });

  it("refuses a density that is not a positive number", () => {
    expect(() => resolveQuantity({ grams: 10, density: 0 }, "oil")).toThrow(RecipeError);
  });
});

function recipe(over: Partial<RawRecipe> = {}): RawRecipe {
  return {
    ingredients: [
      { id: "flour", name: "Flour", grams: 240 },
      { id: "butter", name: "Butter", grams: 200, divided: true },
    ],
    steps: [
      { id: "rub", do: "Rub in.", uses: ["flour", { id: "butter", grams: 120 }] },
      { id: "top", do: "Dot the top.", uses: ["rub", { id: "butter", grams: 80 }] },
    ],
    ...over,
  };
}

describe("resolveRecipe — rows", () => {
  it("gives every use a row, and a divided ingredient one row per part", () => {
    const resolved = resolveRecipe(recipe(), "demo");
    expect(resolved.rows.map((row) => row.key)).toEqual(["flour", "butter#0", "butter#1"]);
    expect(resolved.rows.map((row) => metric(row.quantity))).toEqual(["240 g", "120 g", "80 g"]);
    expect(resolved.rows.map((row) => metric(row.total))).toEqual([undefined, "200 g", "200 g"]);
    expect(resolved.warnings).toEqual([]);
  });

  it("points each step's ingredient use at the row it owns", () => {
    const resolved = resolveRecipe(recipe(), "demo");
    const keys = resolved.steps.map((step) =>
      step.uses.map((use) => (use.kind === "ingredient" ? use.rowKey : `→${use.id}`)),
    );
    expect(keys).toEqual([
      ["flour", "butter#0"],
      ["→rub", "butter#1"],
    ]);
  });

  it("titles a step from its output id unless one is given", () => {
    const resolved = resolveRecipe(
      recipe({
        steps: [
          { id: "brown-butter", do: "Brown it.", uses: [{ id: "butter", grams: 200 }] },
          { id: "rub", title: "Combine", do: "Rub in.", uses: ["flour", "brown-butter"] },
        ],
      }),
      "demo",
    );
    expect(resolved.steps.map((step) => step.title)).toEqual(["Brown butter", "Combine"]);
  });
});

/** base → left and right, the shape only a divided output can hold. */
function shared(over: { divided?: boolean; parts?: [number, number] } = {}): RawRecipe {
  const [first, second] = over.parts ?? [200, 160];
  return {
    ingredients: [
      { id: "flour", name: "Flour", grams: 240 },
      { id: "butter", name: "Butter", grams: 200, divided: true },
      { id: "salt", name: "Salt", grams: 6 },
    ],
    steps: [
      {
        id: "base",
        divided: over.divided,
        do: "Warm.",
        uses: ["flour", { id: "butter", grams: 120 }],
      },
      {
        id: "left",
        do: "Left.",
        uses: [over.divided ? { id: "base", grams: first } : "base", "salt"],
      },
      {
        id: "right",
        do: "Right.",
        uses: [
          over.divided ? { id: "base", grams: second } : "base",
          { id: "butter", grams: 80 },
        ],
      },
      { id: "finish", do: "Finish.", uses: ["left", "right"] },
    ],
  };
}

describe("resolveRecipe — the merge tree", () => {
  it("fails when an undivided output is consumed by two steps", () => {
    expect(() => resolveRecipe(shared(), "demo")).toThrow(
      /step output "base" is used by both "left" and "right"; a recipe is a merge tree, so mark it `divided: true` and name each part\./,
    );
  });

  it("fails when the recipe ends in more than one step", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          steps: [
            { id: "rub", do: "Rub.", uses: ["flour", { id: "butter", grams: 120 }] },
            { id: "melt", do: "Melt.", uses: [{ id: "butter", grams: 80 }] },
          ],
        }),
        "demo",
      ),
    ).toThrow(/ends in 2 steps \("rub", "melt"\); a recipe finishes in one\./);
  });

  it("fails when an ingredient is used by two steps without being divided", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          ingredients: [{ id: "flour", name: "Flour", grams: 240 }],
          steps: [
            { id: "dust", do: "Dust.", uses: ["flour"] },
            { id: "mix", do: "Mix.", uses: ["dust", "flour"] },
          ],
        }),
        "demo",
      ),
    ).toThrow(
      /ingredient "flour" is used by more than one step; mark it `divided: true` and name each part\./,
    );
  });

  it("fails when an ingredient is never used", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          ingredients: [
            { id: "flour", name: "Flour", grams: 240 },
            { id: "butter", name: "Butter", grams: 200, divided: true },
            { id: "salt", name: "Salt", grams: 6 },
          ],
        }),
        "demo",
      ),
    ).toThrow(/ingredient "salt" is never used by a step; every row belongs to a cell\./);
  });

  it("fails on an unknown or forward reference", () => {
    expect(() =>
      resolveRecipe(
        recipe({ steps: [{ id: "mix", do: "Mix.", uses: ["flour", "later"] }] }),
        "demo",
      ),
    ).toThrow(/uses "later", which is neither an ingredient nor an earlier step/);
  });

  it("fails on a duplicated id across ingredients and steps", () => {
    expect(() =>
      resolveRecipe(recipe({ steps: [{ id: "flour", do: "Mix.", uses: ["flour"] }] }), "demo"),
    ).toThrow(/uses the id "flour" twice/);
  });

  it("fails when a step takes part of an output that is not divided", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          steps: [
            { id: "rub", do: "Rub.", uses: ["flour", { id: "butter", grams: 200 }] },
            { id: "half", do: "Halve.", uses: [{ id: "rub", grams: 100 }] },
          ],
        }),
        "demo",
      ),
    ).toThrow(/takes part of step output "rub", which is not marked `divided: true`/);
  });
});

describe("resolveRecipe — divided outputs", () => {
  it("draws the output once and refers back to it for every later part", () => {
    const resolved = resolveRecipe(shared({ divided: true }), "demo");
    expect(resolved.warnings).toEqual([]);
    expect(resolved.rows.map((row) => row.key)).toEqual([
      "flour",
      "butter#0",
      "salt",
      "base#1",
      "butter#1",
    ]);
    const reference = resolved.rows.find((row) => row.key === "base#1")!;
    expect(reference.source).toBe("output");
    expect(reference.sourceId).toBe("base");
    expect(reference.quantity.kind).toBe("mass");
    // The output's mass is what its own inputs weigh: 240 g flour + 120 g butter.
    expect(reference.total?.metric).toBe("360 g");

    const [, left, right] = resolved.steps;
    const first = left!.uses[0]!;
    const second = right!.uses[0]!;
    expect(first.kind === "step" && first.rowKey).toBeUndefined();
    expect(second.kind === "step" && second.rowKey).toBe("base#1");
  });

  it("fails when the parts of an output exceed what it weighs", () => {
    expect(() => resolveRecipe(shared({ divided: true, parts: [300, 200] }), "demo")).toThrow(
      /divided output "base" is used 500 g across its steps but only 360 g is listed\./,
    );
  });

  it("warns when the parts of an output fall short", () => {
    const resolved = resolveRecipe(shared({ divided: true, parts: [100, 100] }), "demo");
    expect(resolved.warnings).toEqual([
      'divided output "base" lists 360 g but its steps use 200 g.',
    ]);
  });

  it("fails when a divided output is used without naming a part", () => {
    const raw = shared({ divided: true });
    raw.steps[1]!.uses[0] = "base";
    expect(() => resolveRecipe(raw, "demo")).toThrow(
      /uses divided output "base" without a quantity; name the part it takes\./,
    );
  });

  it("takes the parts on trust when the output carries an unmeasurable amount", () => {
    const resolved = resolveRecipe(
      {
        ingredients: [
          { id: "flour", name: "Flour", grams: 240 },
          { id: "vanilla", name: "Vanilla", amount: "a splash" },
        ],
        steps: [
          { id: "base", divided: true, do: "Stir.", uses: ["flour", "vanilla"] },
          { id: "left", do: "Left.", uses: [{ id: "base", grams: 100 }] },
          { id: "right", do: "Right.", uses: [{ id: "base", grams: 100 }] },
          { id: "finish", do: "Finish.", uses: ["left", "right"] },
        ],
      },
      "demo",
    );
    expect(resolved.warnings).toEqual([]);
    expect(resolved.rows.find((row) => row.key === "base#1")!.total).toBeUndefined();
  });
});

describe("resolveRecipe — counted things", () => {
  it("reads a count on its own, and with the weight beside it", () => {
    const eggs = resolveQuantity({ count: 2, unit: "egg" }, "eggs");
    expect(eggs).toMatchObject({ kind: "count", customary: "2 eggs", metric: "2 eggs" });

    const can = resolveQuantity({ count: 1, unit: "can", grams: 396 }, "milk");
    expect(can).toMatchObject({
      kind: "count",
      customary: "1 can (396 g)",
      metric: "396 g",
      grams: 396,
    });
  });

  it("refuses a count that is also a measurement or an amount", () => {
    expect(() => resolveQuantity({ count: 1, unit: "can", customary: "2 cups" }, "x")).toThrow(
      /a `count:` is not a measurement, so it cannot also carry `customary:` or `amount:`/,
    );
    expect(() => resolveQuantity({ count: 1, unit: "can", amount: "some" }, "x")).toThrow(
      /cannot also carry `customary:` or `amount:`/,
    );
  });

  it("refuses a count with no unit to count", () => {
    expect(() => resolveQuantity({ count: 2 }, "eggs")).toThrow(
      /a `count:` needs the `unit:` it counts — "box", "egg"\./,
    );
  });

  it("divides a counted ingredient in count space", () => {
    const resolved = resolveRecipe(
      {
        ingredients: [
          { id: "flour", name: "Flour", grams: 240 },
          { id: "egg", name: "Large eggs", count: 3, unit: "egg", divided: true },
        ],
        steps: [
          { id: "batter", do: "Mix.", uses: ["flour", { id: "egg", count: 2 }] },
          { id: "wash", do: "Brush.", uses: ["batter", { id: "egg", count: 1 }] },
        ],
      },
      "demo",
    );
    expect(resolved.warnings).toEqual([]);
    expect(resolved.rows.map((row) => row.key)).toEqual(["flour", "egg#0", "egg#1"]);
    expect(resolved.rows.map((row) => customary(row.quantity))).toEqual([
      "8½ oz",
      "2 eggs",
      "1 egg",
    ]);
    expect(customary(resolved.rows[1]!.total)).toBe("3 eggs");
  });

  it("fails and warns about counted parts in counted words", () => {
    const over = () =>
      resolveRecipe(
        {
          ingredients: [{ id: "egg", name: "Eggs", count: 2, unit: "egg", divided: true }],
          steps: [
            { id: "batter", do: "Mix.", uses: [{ id: "egg", count: 2 }] },
            { id: "wash", do: "Brush.", uses: ["batter", { id: "egg", count: 1 }] },
          ],
        },
        "demo",
      );
    expect(over).toThrow(/divided ingredient "egg" is used 3 eggs across its steps but only 2 eggs is listed\./);

    const under = resolveRecipe(
      {
        ingredients: [{ id: "egg", name: "Eggs", count: 3, unit: "egg", divided: true }],
        steps: [
          { id: "batter", do: "Mix.", uses: [{ id: "egg", count: 1 }] },
          { id: "wash", do: "Brush.", uses: ["batter", { id: "egg", count: 1 }] },
        ],
      },
      "demo",
    );
    expect(under.warnings).toEqual([
      'divided ingredient "egg" lists 3 eggs but its steps use 2 eggs.',
    ]);
  });

  it("asks for a counted part in counts, not grams", () => {
    expect(() =>
      resolveRecipe(
        {
          ingredients: [{ id: "egg", name: "Eggs", count: 2, unit: "egg", divided: true }],
          steps: [
            { id: "batter", do: "Mix.", uses: [{ id: "egg", grams: 50 }] },
            { id: "wash", do: "Brush.", uses: ["batter", { id: "egg", count: 1 }] },
          ],
        },
        "demo",
      ),
    ).toThrow(/"egg" is counted in eggs, so name the part as `count:`\./);
  });
});

describe("resolveRecipe — unmeasurable amounts", () => {
  it("keeps an `amount:` ingredient as a row that scaling never touches", () => {
    const resolved = resolveRecipe(
      recipe({
        ingredients: [
          { id: "flour", name: "Flour", grams: 240 },
          { id: "butter", name: "Butter", grams: 200, divided: true },
          { id: "pepper", name: "Black pepper", amount: "to taste" },
        ],
        steps: [
          { id: "rub", do: "Rub in.", uses: ["flour", { id: "butter", grams: 120 }] },
          { id: "top", do: "Dot.", uses: ["rub", { id: "butter", grams: 80 }, "pepper"] },
        ],
      }),
      "demo",
    );
    expect(resolved.rows.map((row) => row.quantity.kind)).toEqual([
      "mass",
      "mass",
      "mass",
      "free",
    ]);
    expect(resolved.warnings).toEqual([]);
  });

  it("refuses to divide something with no total", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          ingredients: [{ id: "salt", name: "Salt", amount: "to taste", divided: true }],
          steps: [{ id: "mix", do: "Mix.", uses: [{ id: "salt", grams: 2 }] }],
        }),
        "demo",
      ),
    ).toThrow(/an `amount:` has no total to divide/);
  });

  it("still requires an unmeasurable ingredient to be used", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          ingredients: [
            { id: "flour", name: "Flour", grams: 240 },
            { id: "butter", name: "Butter", grams: 200, divided: true },
            { id: "pepper", name: "Black pepper", amount: "to taste" },
          ],
        }),
        "demo",
      ),
    ).toThrow(/ingredient "pepper" is never used by a step/);
  });
});

describe("resolveRecipe — divided quantities", () => {
  it("warns when the parts fall short of the total", () => {
    const resolved = resolveRecipe(
      recipe({
        steps: [
          { id: "rub", do: "Rub in.", uses: ["flour", { id: "butter", grams: 120 }] },
          { id: "top", do: "Dot.", uses: ["rub", { id: "butter", grams: 20 }] },
        ],
      }),
      "demo",
    );
    expect(resolved.warnings).toEqual([
      'divided ingredient "butter" lists 200 g but its steps use 140 g.',
    ]);
  });

  it("fails when the parts exceed the total", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          steps: [
            { id: "rub", do: "Rub in.", uses: ["flour", { id: "butter", grams: 150 }] },
            { id: "top", do: "Dot.", uses: ["rub", { id: "butter", grams: 100 }] },
          ],
        }),
        "demo",
      ),
    ).toThrow(
      /divided ingredient "butter" is used 250 g across its steps but only 200 g is listed\./,
    );
  });

  it("accepts parts that sum to the total inside the rounding tolerance", () => {
    const resolved = resolveRecipe(
      recipe({
        ingredients: [
          { id: "flour", name: "Flour", grams: 240 },
          { id: "milk", name: "Milk", grams: 300, density: 1.03, divided: true },
        ],
        steps: [
          { id: "batter", do: "Mix.", uses: ["flour", { id: "milk", customary: "½ cup" }] },
          { id: "loosen", do: "Loosen.", uses: ["batter", { id: "milk", grams: 178 }] },
        ],
      }),
      "demo",
    );
    expect(resolved.warnings).toEqual([]);
  });

  it("fails when a step takes part of an ingredient that is not divided", () => {
    expect(() =>
      resolveRecipe(
        recipe({
          ingredients: [{ id: "flour", name: "Flour", grams: 240 }],
          steps: [{ id: "mix", do: "Mix.", uses: [{ id: "flour", grams: 100 }] }],
        }),
        "demo",
      ),
    ).toThrow(/takes part of "flour", which is not marked `divided: true`/);
  });

  it("fails when a divided ingredient is used without naming its part", () => {
    expect(() =>
      resolveRecipe(recipe({ steps: [{ id: "rub", do: "Rub in.", uses: ["flour", "butter"] }] }), "demo"),
    ).toThrow(/uses divided ingredient "butter" without a quantity/);
  });

  it("names the recipe and the ingredient in a conversion failure", () => {
    expect(() =>
      resolveRecipe(
        recipe({ ingredients: [{ id: "stock", name: "Chicken stock", customary: "2 cups" }] }),
        "sunday-soup",
      ),
    ).toThrow(/recipe "sunday-soup" ingredient "Chicken stock": "2 cups" is a volume/);
  });
});
