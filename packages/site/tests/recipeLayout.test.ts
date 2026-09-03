import { describe, expect, it } from "vitest";
import { layoutRecipe, streamStarts, type StepNode } from "../src/recipes/layout";
import { isMeasured, resolveRecipe, type Quantity, type RawRecipe } from "../src/recipes/model";

/** A quantity's customary reading, or undefined when it has none to give. */
const customary = (quantity?: Quantity) =>
  quantity && isMeasured(quantity) ? quantity.customary : undefined;

function step(id: string, ...uses: StepNode["uses"]): StepNode {
  return { id, uses };
}

/** A step that holds off until just before whatever needs it. */
function late(id: string, ...uses: StepNode["uses"]): StepNode {
  return { id, uses, start: "late" };
}

/** Leaf rows: ingredient uses. */
function ing(...keys: string[]): StepNode["uses"] {
  return keys.map((rowKey) => ({ id: rowKey, rowKey }));
}

/** A step whose own subtree is drawn here. */
function out(...ids: string[]): StepNode["uses"] {
  return ids.map((id) => ({ id }));
}

/** A later part of a divided output: a leaf row that refers back to it. */
function part(id: string, index: number): StepNode["uses"] {
  return [{ id, rowKey: `${id}#${index}` }];
}

/** Each step as `[row, rowspan, column, colspan]`. */
function spans(layout: ReturnType<typeof layoutRecipe>) {
  return Object.fromEntries(
    layout.steps.map((placement) => [
      placement.id,
      [placement.row, placement.rowspan, placement.column, placement.colspan],
    ]),
  );
}

describe("layoutRecipe — traversal order", () => {
  it("orders rows by an in-order walk of the merge tree", () => {
    // The walk enters the root and descends into each input in turn, so a
    // sub-step's rows land where that sub-step is used, not where it was
    // written.
    const layout = layoutRecipe([
      step("wet", ...ing("egg", "oil")),
      step("dry", ...ing("flour", "salt")),
      step("batter", ...out("dry"), ...ing("water"), ...out("wet")),
    ]);
    expect(layout.rows).toEqual(["flour", "salt", "water", "egg", "oil"]);
  });

  it("keeps every subtree on a contiguous run by construction", () => {
    const layout = layoutRecipe([
      step("a", ...ing("a1", "a2")),
      step("b", ...ing("b1", "b2")),
      step("c", ...out("a"), ...ing("c1")),
      step("d", ...out("c"), ...out("b")),
    ]);
    expect(layout.rows).toEqual(["a1", "a2", "c1", "b1", "b2"]);
    expect(spans(layout)).toEqual({
      a: [0, 2, 0, 1],
      // "b" is made at once and holds its columns until "d" takes it.
      b: [3, 2, 0, 2],
      c: [0, 3, 1, 1],
      d: [0, 5, 2, 1],
    });
  });
});

describe("layoutRecipe — placement", () => {
  // "early" needs nothing, so it can go at column 0; the chain that joins it
  // takes two columns to catch up, which gives "early" a window two wide.
  const window = (start?: "late") => [
    start ? late("early", ...ing("a", "b")) : step("early", ...ing("a", "b")),
    step("chain", ...ing("c")),
    step("longer", ...out("chain")),
    step("finish", ...out("longer"), ...out("early")),
  ];

  it("takes the early end of the window by default, and stretches to its consumer", () => {
    const layout = layoutRecipe(window());
    expect(layout.columns).toBe(3);
    // Placed at 0, and its cell holds columns 0–1 until the finish takes it.
    expect(spans(layout).early).toEqual([1, 2, 0, 2]);
    expect(spans(layout).longer).toEqual([0, 1, 1, 1]);
    // Nothing is left uncovered: the work is done and the cell says so.
    expect(layout.waits).toEqual([]);
  });

  it("takes the late end when the step says so, and hatches the wait before it", () => {
    const layout = layoutRecipe(window("late"));
    expect(layout.columns).toBe(3);
    expect(spans(layout).early).toEqual([1, 2, 1, 1]);
    // Its rows are not in play until it happens.
    expect(layout.waits).toEqual([{ row: 1, rowspan: 2, column: 0, colspan: 1 }]);
  });

  it("puts an early and a late step of the same window in different columns", () => {
    const layout = layoutRecipe([
      step("soon", ...ing("a")),
      late("held", ...ing("b")),
      step("chain", ...ing("c")),
      step("longer", ...out("chain")),
      step("finish", ...out("longer"), ...out("soon"), ...out("held")),
    ]);
    expect(layout.columns).toBe(3);
    expect(spans(layout).soon![2]).toBe(0);
    expect(spans(layout).held![2]).toBe(1);
  });

  it("shares a column between steps whose rows do not overlap", () => {
    const layout = layoutRecipe([
      step("cake", ...ing("mix")),
      step("filling", ...ing("cream")),
      step("filled", ...out("cake"), ...out("filling")),
    ]);
    expect(layout.columns).toBe(2);
    const placed = spans(layout);
    expect(placed.cake![2]).toBe(0);
    expect(placed.filling![2]).toBe(0);
    // Packing leaves every step cell exactly one column wide.
    expect(layout.steps.every((placement) => placement.colspan === 1)).toBe(true);
  });

  it("ends in one cell over every row", () => {
    const layout = layoutRecipe([
      step("a", ...ing("a1", "a2")),
      step("b", ...ing("b1")),
      step("c", ...out("a"), ...out("b"), ...ing("c1")),
    ]);
    const last = layout.steps[layout.steps.length - 1]!;
    expect(last.row).toBe(0);
    expect(last.rowspan).toBe(layout.rows.length);
    expect(last.column).toBe(layout.columns - 1);
  });

  it("tiles the grid with no cell left over", () => {
    const steps = [
      step("a", ...ing("a1", "a2")),
      step("b", ...ing("b1", "b2")),
      step("c", ...out("a"), ...ing("c1")),
      step("d", ...out("c"), ...out("b")),
    ];
    const layout = layoutRecipe(steps);
    // Every (row, column) is covered exactly once by a step cell or by a
    // hatched block, whichever side of its step the waiting falls on.
    const cover = layout.rows.map(() => new Array<number>(layout.columns).fill(0));
    const mark = (block: { row: number; rowspan: number; column: number; colspan: number }) => {
      for (let row = block.row; row < block.row + block.rowspan; row += 1) {
        for (let col = block.column; col < block.column + block.colspan; col += 1) {
          cover[row]![col]! += 1;
        }
      }
    };
    layout.steps.forEach(mark);
    layout.waits.forEach(mark);
    expect(cover.flat().every((count) => count === 1)).toBe(true);
  });

  it("never leaves a gap to the right of a step, only ahead of one", () => {
    // A stretched cell closes every gap after its step, so a hatch can only
    // ever be a row that has not come into play yet — it starts at column 0.
    const shapes: StepNode[][] = [
      [
        step("a", ...ing("a1", "a2")),
        step("b", ...ing("b1", "b2")),
        step("c", ...out("a"), ...ing("c1")),
        step("d", ...out("c"), ...out("b")),
      ],
      [
        step("one", ...ing("a")),
        step("two", ...out("one"), ...ing("b")),
        late("three", ...ing("c")),
        step("four", ...out("two"), ...out("three")),
      ],
      [
        step("syrup", ...ing("sugar", "milk")),
        step("dough", ...ing("flour"), ...out("syrup")),
        late("glaze", ...part("syrup", 1), ...ing("butter")),
        step("buns", ...out("dough", "glaze")),
      ],
    ];
    for (const shape of shapes) {
      for (const block of layoutRecipe(shape).waits) expect(block.column).toBe(0);
    }
  });

  it("places every step at its window's own end, never sliding off it", () => {
    // The guards against a collision and an exhausted window are unreachable
    // for a merge tree: two steps whose rows overlap are ancestor and
    // descendant, and a descendant is always placed below its ancestor's
    // floor. This asserts the claim rather than trusting it — every step
    // lands exactly on the end its `start` asks for.
    const shapes: StepNode[][] = [
      [
        step("a", ...ing("a1", "a2")),
        step("b", ...ing("b1", "b2")),
        step("c", ...out("a"), ...ing("c1")),
        step("d", ...out("c"), ...out("b")),
      ],
      [
        late("a", ...ing("a1")),
        late("b", ...ing("b1")),
        step("c", ...ing("c1")),
        step("d", ...out("a"), ...out("b"), ...out("c")),
      ],
      [
        step("deep1", ...ing("x")),
        step("deep2", ...out("deep1")),
        step("deep3", ...out("deep2")),
        late("side", ...ing("y")),
        step("join", ...out("deep3"), ...out("side")),
      ],
    ];
    for (const shape of shapes) {
      const layout = layoutRecipe(shape);
      const placed = new Map(layout.steps.map((p) => [p.id, p.column]));
      // Recomputing the window here from the finished placement: a step sits
      // one past its highest input, or one before its earliest consumer.
      for (const node of shape) {
        const inputs = node.uses.filter((use) => shape.some((s) => s.id === use.id));
        const low = inputs.reduce((after, use) => Math.max(after, placed.get(use.id)! + 1), 0);
        const takers = shape.filter((s) => s.uses.some((use) => use.id === node.id));
        const high = takers.reduce(
          (soonest, taker) => Math.min(soonest, placed.get(taker.id)! - 1),
          layout.columns - 1,
        );
        expect(placed.get(node.id)).toBe(node.start === "late" ? high : low);
      }
    }
  });
});

describe("layoutRecipe — the waiting region", () => {
  it("leaves nothing hatched when both streams start at once", () => {
    const layout = layoutRecipe([
      step("first", ...ing("a")),
      step("second", ...ing("b")),
      step("join", ...out("first"), ...out("second")),
    ]);
    expect(layout.rows).toEqual(["a", "b"]);
    expect(layout.waits).toEqual([]);
    // They are still two streams, ruled apart by the step that claims them.
    expect(streamStarts(layout.firstStep)).toEqual([false, true]);
  });

  it("hatches only the row that joins late; the early one stretches instead", () => {
    const layout = layoutRecipe([
      step("one", ...ing("a")),
      step("two", ...out("one"), ...ing("b")),
      step("three", ...ing("c")),
      step("four", ...out("two"), ...out("three")),
    ]);
    expect(layout.rows).toEqual(["a", "b", "c"]);
    // "b" joins at "two", so column 0 is not in play for it; "c" is toasted
    // at column 0 and its cell reaches across to the join.
    expect(layout.waits).toEqual([{ row: 1, rowspan: 1, column: 0, colspan: 1 }]);
    expect(spans(layout).three).toEqual([2, 1, 0, 2]);
    expect(layout.firstStep).toEqual(["one", "two", "three"]);
  });
});

describe("layoutRecipe — divided outputs", () => {
  it("draws the output where it is first taken and rows its later parts", () => {
    const layout = layoutRecipe([
      step("syrup", ...ing("sugar", "milk")),
      step("dough", ...ing("flour"), ...out("syrup")),
      step("glaze", ...part("syrup", 1), ...ing("butter")),
      step("buns", ...out("dough", "glaze")),
    ]);
    // The syrup's own rows sit inside the dough branch; the glaze receives it
    // as a single referencing row rather than a second copy of its rows.
    expect(layout.rows).toEqual(["flour", "sugar", "milk", "syrup#1", "butter"]);
    expect(layout.columns).toBe(3);
    expect(spans(layout)).toEqual({
      syrup: [1, 2, 0, 1],
      dough: [0, 3, 1, 1],
      glaze: [3, 2, 1, 1],
      buns: [0, 5, 2, 1],
    });
    expect(layout.waits).toEqual([
      { row: 0, rowspan: 1, column: 0, colspan: 1 },
      { row: 3, rowspan: 2, column: 0, colspan: 1 },
    ]);
  });
});

describe("layoutRecipe over a resolved recipe", () => {
  const raw: RawRecipe = {
    yield: "8 buns",
    serves: 4,
    ingredients: [
      { id: "flour", name: "Flour", grams: 240 },
      { id: "sugar", name: "Sugar", customary: "4 oz" },
      { id: "milk", name: "Milk", grams: 245, density: 1.03 },
      { id: "butter", name: "Butter", grams: 226, prep: "softened", divided: true },
      { id: "salt", name: "Salt", customary: "1 tsp", density: 1.2 },
    ],
    steps: [
      {
        id: "dough",
        do: "Knead.",
        uses: ["flour", "salt", { id: "butter", grams: 170 }, "milk"],
      },
      { id: "glaze", do: "Beat.", uses: ["sugar", { id: "butter", grams: 56 }] },
      { id: "buns", do: "Bake.", uses: ["dough", "glaze"] },
    ],
  };

  it("places each part of a divided ingredient at its own use", () => {
    const resolved = resolveRecipe(raw, "sticky-milk-buns");
    const layout = layoutRecipe(resolved.steps);
    expect(resolved.warnings).toEqual([]);
    expect(layout.rows).toEqual(["flour", "salt", "butter#0", "milk", "sugar", "butter#1"]);

    const byKey = new Map(resolved.rows.map((row) => [row.key, row]));
    expect(customary(byKey.get("butter#0")!.quantity)).toBe("6 oz");
    expect(customary(byKey.get("butter#1")!.quantity)).toBe("2 oz");
    // Both parts carry the whole amount, so the column still reads as a
    // shopping list.
    expect(customary(byKey.get("butter#0")!.total)).toBe("8 oz");
    expect(customary(byKey.get("butter#1")!.total)).toBe("8 oz");
    expect(byKey.get("flour")!.total).toBeUndefined();
  });

  it("packs the two branches into one column and finishes in the next", () => {
    const layout = layoutRecipe(resolveRecipe(raw, "sticky-milk-buns").steps);
    expect(layout.columns).toBe(2);
    expect(spans(layout)).toEqual({
      dough: [0, 4, 0, 1],
      glaze: [4, 2, 0, 1],
      buns: [0, 6, 1, 1],
    });
    expect(layout.waits).toEqual([]);
    expect(streamStarts(layout.firstStep).filter(Boolean)).toHaveLength(1);
  });

  // The second fixture's shape: a syrup divided between two later steps, a
  // glaze held back to the end of its window, and a crumb toasted at once.
  const shared: RawRecipe = {
    ingredients: [
      { id: "flour", name: "Bread flour", customary: "2 cups" },
      { id: "sugar", name: "Granulated sugar", customary: "4 oz" },
      { id: "milk", name: "Whole milk", customary: "1 cup" },
      { id: "butter", name: "Unsalted butter", grams: 226, divided: true },
      { id: "salt", name: "Table salt", amount: "to taste" },
      { id: "oats", name: "Rolled oats", grams: 90 },
    ],
    steps: [
      { id: "syrup", divided: true, do: "Warm.", uses: ["sugar", "milk"] },
      {
        id: "dough",
        do: "Knead.",
        uses: ["flour", "salt", { id: "butter", grams: 170 }, { id: "syrup", grams: 240 }],
      },
      { id: "proofed", do: "Prove.", uses: ["dough"] },
      {
        id: "glaze",
        start: "late",
        do: "Melt.",
        uses: [{ id: "syrup", grams: 117 }, { id: "butter", grams: 56 }],
      },
      { id: "crumb", do: "Toast.", uses: ["oats"] },
      { id: "buns", do: "Bake.", uses: ["proofed", "glaze", "crumb"] },
    ],
  };

  it("holds the late step back and stretches the early one across", () => {
    const resolved = resolveRecipe(shared, "milk-syrup-buns");
    const layout = layoutRecipe(resolved.steps);
    expect(resolved.warnings).toEqual([]);
    expect(layout.rows).toEqual([
      "flour",
      "salt",
      "butter#0",
      "sugar",
      "milk",
      "syrup#1",
      "butter#1",
      "oats",
    ]);
    expect(layout.columns).toBe(4);
    expect(spans(layout)).toEqual({
      syrup: [3, 2, 0, 1],
      dough: [0, 5, 1, 1],
      proofed: [0, 5, 2, 1],
      // Held to the far end of its window — beside the proof, not the dough.
      glaze: [5, 2, 2, 1],
      // Toasted at once, and its cell holds columns 0–2 until the bake.
      crumb: [7, 1, 0, 3],
      buns: [0, 8, 3, 1],
    });
    expect(layout.waits).toEqual([
      { row: 0, rowspan: 3, column: 0, colspan: 1 },
      { row: 5, rowspan: 2, column: 0, colspan: 2 },
    ]);
  });

  it("packs the late glaze beside the proof and the early crumb beside the syrup", () => {
    const layout = layoutRecipe(resolveRecipe(shared, "milk-syrup-buns").steps);
    const at = (column: number) =>
      layout.steps.filter((placement) => placement.column === column).map((p) => p.id);
    expect(at(0)).toEqual(["syrup", "crumb"]);
    expect(at(2)).toEqual(["proofed", "glaze"]);
  });
});
