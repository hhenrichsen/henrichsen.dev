import { describe, expect, it } from "vitest";
import { buildMethod } from "../src/recipes/method";
import { layoutRecipe } from "../src/recipes/layout";
import { resolveRecipe, type RawRecipe } from "../src/recipes/model";

/** The method of a raw recipe, numbered the way the page numbers it. */
function methodOf(raw: RawRecipe, slug: string) {
  const steps = resolveRecipe(raw, slug).steps;
  const layout = layoutRecipe(steps);
  const columnOf = new Map(layout.steps.map((placement) => [placement.id, placement.column]));
  return buildMethod(steps, columnOf, layout.columns).entries;
}

/**
 * Entries as `NN Title`, in list order. A step packed beside another shares
 * its column and so carries no number — it reads as `· Title`.
 */
function shape(entries: ReturnType<typeof methodOf>): string[] {
  return entries.map((entry) =>
    entry.ordinal === undefined
      ? `· ${entry.step.title}`
      : `${String(entry.ordinal).padStart(2, "0")} ${entry.step.title}`,
  );
}

const CAKE: RawRecipe = {
  ingredients: [
    { id: "mix", name: "Cake mix", count: 1, unit: "box" },
    { id: "cream", name: "Heavy cream", customary: "1½ cups" },
    { id: "wafers", name: "Nilla wafers", count: 1, unit: "box", divided: true },
    { id: "whip", name: "Cool Whip", count: 1, unit: "tub" },
  ],
  steps: [
    { id: "baked", do: "Bake.", uses: ["mix"] },
    { id: "poked", do: "Poke.", uses: ["baked"] },
    { id: "filling", do: "Whisk.", uses: ["cream"] },
    { id: "filled", do: "Pour.", uses: ["poked", "filling"] },
    { id: "chilled", do: "Chill.", uses: ["filled"] },
    { id: "crushed", do: "Crush.", uses: [{ id: "wafers", count: 0.5 }] },
    {
      id: "cake",
      do: "Garnish.",
      uses: ["chilled", "whip", "crushed", { id: "wafers", count: 0.5 }],
    },
  ],
};

describe("buildMethod", () => {
  it("lists a packed step straight after the step whose column it shares", () => {
    // The filling and the crush need nothing, so both are placed in the first
    // column beside the cake mix — and both are listed right after it,
    // unnumbered, because the number names the column.
    expect(shape(methodOf(CAKE, "cake"))).toEqual([
      "01 Baked",
      "· Filling",
      "· Crushed",
      "02 Poked",
      "03 Filled",
      "04 Chilled",
      "05 Cake",
    ]);
  });

  it("gives every column exactly one numbered entry", () => {
    const steps = resolveRecipe(CAKE, "cake").steps;
    const layout = layoutRecipe(steps);
    const method = methodOf(CAKE, "cake");
    // The numbers run 1..columns with none repeated and none missing, and
    // every step appears exactly once whether it is numbered or not.
    expect(method.filter((entry) => entry.ordinal !== undefined).map((e) => e.ordinal)).toEqual(
      Array.from({ length: layout.columns }, (_, index) => index + 1),
    );
    expect(method).toHaveLength(steps.length);
    // And each numbered entry really does sit in the column it names.
    const column = new Map(layout.steps.map((placement) => [placement.id, placement.column]));
    for (const entry of method) {
      if (entry.ordinal !== undefined) expect(column.get(entry.step.id)! + 1).toBe(entry.ordinal);
    }
  });

  it("follows the longest chain, not the authored order, at a join", () => {
    // "sauce" is written first and used first, but the roast is the main line.
    expect(
      shape(
        methodOf(
          {
            ingredients: [
              { id: "cream", name: "Heavy cream", customary: "1 cup" },
              { id: "beef", name: "Beef", grams: 900 },
            ],
            steps: [
              { id: "sauce", do: "Reduce.", uses: ["cream"] },
              { id: "seared", do: "Sear.", uses: ["beef"] },
              { id: "roasted", do: "Roast.", uses: ["seared"] },
              { id: "plated", do: "Plate.", uses: ["sauce", "roasted"] },
            ],
          },
          "roast",
        ),
      ),
    ).toEqual(["01 Seared", "· Sauce", "02 Roasted", "03 Plated"]);
  });

  it("follows the timing knob, so the list reads in the order the table shows", () => {
    // Holding a stream back moves it in the table, and the method moves with
    // it: the two readings never disagree about when to start something.
    const early: RawRecipe = {
      ingredients: [
        { id: "cream", name: "Heavy cream", customary: "1 cup" },
        { id: "beef", name: "Beef", grams: 900 },
      ],
      steps: [
        { id: "sauce", do: "Reduce.", uses: ["cream"] },
        { id: "seared", do: "Sear.", uses: ["beef"] },
        { id: "roasted", do: "Roast.", uses: ["seared"] },
        { id: "plated", do: "Plate.", uses: ["sauce", "roasted"] },
      ],
    };
    const held: RawRecipe = {
      ...early,
      steps: early.steps.map((step) =>
        step.id === "sauce" ? { ...step, start: "late" as const } : step,
      ),
    };
    // The table does move: the sauce slides from column 0 to column 1.
    const columnOf = (raw: RawRecipe) => {
      const layout = layoutRecipe(resolveRecipe(raw, "roast").steps);
      return layout.steps.find((placement) => placement.id === "sauce")!.column;
    };
    expect(columnOf(early)).toBe(0);
    expect(columnOf(held)).toBe(1);
    // And the list follows it out of the first column into the second.
    expect(shape(methodOf(early, "roast"))).toEqual([
      "01 Seared",
      "· Sauce",
      "02 Roasted",
      "03 Plated",
    ]);
    expect(shape(methodOf(held, "roast"))).toEqual([
      "01 Seared",
      "02 Roasted",
      "· Sauce",
      "03 Plated",
    ]);
  });

  it("leaves a straight recipe as a flat list", () => {
    expect(
      shape(
        methodOf(
          {
            ingredients: [{ id: "flour", name: "Flour", grams: 240 }],
            steps: [
              { id: "dough", do: "Knead.", uses: ["flour"] },
              { id: "loaf", do: "Bake.", uses: ["dough"] },
            ],
          },
          "bread",
        ),
      ),
    ).toEqual(["01 Dough", "02 Loaf"]);
  });
});

describe("the row-order knob", () => {
  // The only knob: the order of a step's `uses`. Whatever a step lists first
  // has its rows drawn first, so moving a stream's ref up the list moves its
  // block up the chart.
  const base: RawRecipe = {
    ingredients: [
      { id: "flour", name: "Flour", grams: 240 },
      { id: "wafers", name: "Wafers", count: 1, unit: "box" },
    ],
    steps: [
      { id: "dough", do: "Knead.", uses: ["flour"] },
      { id: "crushed", do: "Crush.", uses: ["wafers"] },
      { id: "cake", do: "Finish.", uses: ["dough", "crushed"] },
    ],
  };

  it("draws a stream's rows where its ref sits in the consuming step's uses", () => {
    const under = layoutRecipe(resolveRecipe(base, "demo").steps);
    expect(under.rows).toEqual(["flour", "wafers"]);

    const lifted: RawRecipe = {
      ...base,
      steps: base.steps.map((step) =>
        step.id === "cake" ? { ...step, uses: ["crushed", "dough"] } : step,
      ),
    };
    const above = layoutRecipe(resolveRecipe(lifted, "demo").steps);
    expect(above.rows).toEqual(["wafers", "flour"]);
  });

  it("does not let that reordering demote the main line in the method", () => {
    const lifted: RawRecipe = {
      ...base,
      steps: [
        { id: "dough", do: "Knead.", uses: ["flour"] },
        { id: "risen", do: "Rise.", uses: ["dough"] },
        { id: "crushed", do: "Crush.", uses: ["wafers"] },
        { id: "cake", do: "Finish.", uses: ["crushed", "risen"] },
      ],
    };
    // The wafers now draw first in the table, but the dough chain is longer,
    // so the dough still owns the first column and the crush is listed
    // beside it rather than taking its number.
    expect(layoutRecipe(resolveRecipe(lifted, "demo").steps).rows).toEqual(["wafers", "flour"]);
    expect(shape(methodOf(lifted, "demo"))).toEqual([
      "01 Dough",
      "· Crushed",
      "02 Risen",
      "03 Cake",
    ]);
  });
});
