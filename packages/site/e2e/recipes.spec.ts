import { expect, test } from "@playwright/test";

// The recipe fixtures are draft-only, so this suite sees them because
// playwright.config.ts builds with INCLUDE_DRAFTS=1. The DRAFT_SERVE suite
// (e2e-draft) asserts the other direction: none of it reaches a public page.
//
// One page, no flip: the table is the one-glance summary and the Method below
// carries the detail, under the same numbers and the same output names.

const RECIPE_PATH = "/recipes/sticky-milk-buns";
const RECIPE = ".recipe[data-recipe='sticky-milk-buns']";
const TABLE = `${RECIPE} .recipe-table`;
const METHOD = `${RECIPE} .recipe-method`;
const FLOUR = `${TABLE} .qty[data-grams='240']`;

// The second fixture: a syrup divided between two later steps, a glaze held
// to the late end of its window, a crumb toasted at the first opportunity,
// quantities leaning on the shared density table, and a salt no scale touches.
const SHARED_PATH = "/recipes/milk-syrup-buns";
const SHARED = ".recipe[data-recipe='milk-syrup-buns']";

test.describe("recipes — the page the build ships", () => {
  test.use({ javaScriptEnabled: false });

  test("renders the table and the method together, in customary", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const recipe = page.locator(RECIPE);
    await expect(recipe).toHaveAttribute("data-recipe-units", "customary");
    await expect(page.locator(TABLE)).toBeVisible();
    await expect(page.locator(METHOD)).toBeVisible();

    const flour = page.locator(FLOUR);
    await expect(flour.locator("[data-qty-customary]")).toHaveText("8½ oz");
    await expect(flour.locator("[data-qty-metric]")).toHaveText("240 g");
  });

  test("carries both unit systems in the table and the method alike", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    for (const scope of [TABLE, METHOD]) {
      const first = page.locator(`${scope} .qty[data-grams='240']`).first();
      await expect(first.locator("[data-qty-customary]")).toHaveText("8½ oz");
      await expect(first.locator("[data-qty-metric]")).toHaveText("240 g");
    }
  });

  test("heads each column with its number, output name and timing", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    await expect(page.locator(`${TABLE} .recipe-table__corner-note`)).toHaveText(
      "in order of use ↓",
    );
    // Two columns, not three: the glaze runs alongside the dough and packs
    // into its column, so the header names the spine step and notes the other.
    const heads = page.locator(`${TABLE} thead .recipe-table__head`);
    await expect(heads).toHaveCount(2);
    await expect(heads.locator(".recipe-table__ordinal")).toHaveText(["01", "02"]);
    await expect(heads.locator(".recipe-table__step-name")).toHaveText(["Dough", "Bake"]);
    // The header names the step that owns the column and nothing else; the
    // packed step says who it is from inside its own cell.
    await expect(page.locator(`${TABLE} .recipe-table__parallel`)).toHaveCount(0);
    await expect(heads.nth(1).locator(".recipe-table__step-chrome")).toContainText("22 min");
  });

  test("a packed step's cell leads with its own name", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const named = page.locator(`${TABLE} .recipe-cell__name`);
    await expect(named).toHaveCount(1);
    await expect(named).toHaveText("Glaze");
    // Its column's header belongs to the spine step, so that cell is unnamed.
    const cells = page.locator(`${TABLE} .recipe-table__cell`);
    await expect(cells.nth(0).locator(".recipe-cell__name")).toHaveCount(0);
  });

  test("keeps the meta line to the yield and the step count", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const meta = page.locator(`${RECIPE} .recipe-controls__meta`);
    await expect(meta).toContainText("8 buns");
    await expect(meta).toContainText("3 steps");
    // The serves field already says the servings, and the stream count was
    // chrome nobody read.
    await expect(meta).not.toContainText("serves");
    await expect(meta).not.toContainText("stream");
  });

  test("hides the controls it cannot drive", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    await expect(page.locator(`${RECIPE} .recipe-controls`)).toBeHidden();
    // The checkboxes still tick; only their persistence needs the chunk.
    const box = page.locator(`${TABLE} input[data-recipe-check='row:flour']`).first();
    await box.check();
    await expect(box).toBeChecked();
  });

  test("merges rightward, one row per use, into a final cell over everything", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const rows = page.locator(`${TABLE} tbody tr`);
    // Eight rows for seven ingredients: the divided butter earns one per part,
    // each sitting where that part is used.
    await expect(rows).toHaveCount(8);
    const names = await rows
      .locator("th .recipe-row__name")
      .evaluateAll((cells) => cells.map((cell) => cell.textContent));
    expect(names).toEqual([
      "All-purpose flour",
      "Fine sea salt",
      "Unsalted butter",
      "Large eggs",
      "Whole milk",
      "Granulated sugar",
      "Sweetened condensed milk",
      "Unsalted butter",
    ]);

    // Dough takes rows 0–4 in column 01, the glaze rows 5–7 in the same
    // column, and the bake is one cell over all eight. Packing leaves every
    // step cell exactly one column wide.
    const cells = await page
      .locator(`${TABLE} .recipe-table__cell`)
      .evaluateAll((nodes) =>
        nodes.map((cell) => [cell.getAttribute("rowspan"), cell.getAttribute("colspan")]),
      );
    expect(cells).toEqual([
      ["5", "1"],
      ["8", "1"],
      ["3", "1"],
    ]);
  });

  test("hatches nothing when both streams start at once", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    // Dough and glaze both begin in column 01, so no row waits for anything.
    await expect(page.locator(`${TABLE} .recipe-table__wait`)).toHaveCount(0);
    await expect(page.locator(`${RECIPE} .recipe-table__legend`)).toContainText(
      "Hatched is not in play yet",
    );
  });

  test("rules the boundary where one stream's rows give way to the next", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const streamRows = page.locator(`${TABLE} tbody tr.recipe-table__row--stream`);
    await expect(streamRows).toHaveCount(1);
    await expect(streamRows.locator("th .recipe-row__name")).toHaveText("Granulated sugar");
  });

  test("lets the cell's own span say what it combines", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    // No microlabel spelling out the inputs: the bake's cell already reaches
    // across every row it takes, which is the same statement.
    await expect(page.locator(`${TABLE} .recipe-cell__merge`)).toHaveCount(0);
  });

  test("marks each divided row with the whole amount the shopping list needs", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const divided = page.locator(`${TABLE} .recipe-row__divided`);
    await expect(divided).toHaveCount(2);
    for (const index of [0, 1]) {
      await expect(divided.nth(index).locator("[data-qty-customary]")).toHaveText("8 oz");
    }
    const parts = await page
      .locator(`${TABLE} th .qty [data-qty-customary]`)
      .evaluateAll((nodes) => nodes.map((node) => node.textContent));
    // Row quantity then the divided total, per row.
    expect(parts).toEqual([
      "8½ oz",
      "1 tsp",
      "6 oz",
      "8 oz",
      "2 eggs",
      "1 cup",
      "4 oz",
      "1 can (396 g)",
      "2 oz",
      "8 oz",
    ]);
  });

  test("counts a thing rather than measuring it, weight beside it when there is one", async ({
    page,
  }) => {
    await page.goto(RECIPE_PATH);
    const eggs = page.locator(`${TABLE} .qty--count`).first();
    const can = page.locator(`${TABLE} .qty--count`).nth(1);
    await expect(eggs.locator("[data-qty-customary]")).toHaveText("2 eggs");
    await expect(can.locator("[data-qty-customary]")).toHaveText("1 can (396 g)");
    // One reading, not two stacked: the other register is present but hidden.
    await expect(can.locator("[data-qty-metric]")).toBeHidden();
    await expect(eggs).toHaveAttribute("data-count", "2");
    await expect(eggs).not.toHaveAttribute("data-grams", /./);
  });

  test("every row head starts and ends on its own column boundary", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const report = await page.evaluate(() => {
      const table = document.querySelector(".recipe[data-recipe='sticky-milk-buns'] .recipe-table")!;
      const heads = [...table.querySelectorAll("tbody th")];
      const edges = heads.map((head) => {
        const box = head.getBoundingClientRect();
        return [Math.round(box.left), Math.round(box.right)];
      });
      const first = table.querySelector(".recipe-table__cell")!.getBoundingClientRect();
      return { edges, cellLeft: Math.round(first.left) };
    });
    const [left, right] = report.edges[0]!;
    for (const edge of report.edges) expect(edge).toEqual([left, right]);
    expect(report.cellLeft).toBe(right);
  });

  test("only scrolls sideways when the columns genuinely do not fit", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(RECIPE_PATH);
    const fits = await page.evaluate(() => {
      const wrap = document.querySelector(".recipe-table__wrap")!;
      return wrap.scrollWidth <= wrap.clientWidth + 1;
    });
    expect(fits).toBe(true);
  });
});

test.describe("recipes — the method", () => {
  test.use({ javaScriptEnabled: false });

  test("spells out each column under the number the table gave it", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const entries = page.locator(`${METHOD} > li`);
    await expect(entries).toHaveCount(3);
    // Every numbered entry names the column of the same number; the packed
    // one carries no number and so is not in the header list.
    const headNames = await page
      .locator(`${TABLE} thead .recipe-table__step-name`)
      .evaluateAll((nodes) => nodes.map((node) => node.textContent));
    const numbered = await entries
      .filter({ hasNotText: /^$/ })
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => node.querySelector(".recipe-step__ordinal")?.textContent?.trim())
          .map((node) => node.querySelector(".recipe-step__title")!.textContent),
      );
    expect(numbered).toEqual(headNames);
  });

  test("lists what each step takes, quantities included", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const takes = page.locator(`${METHOD} > li`).first().locator("> * > .recipe-step__takes");
    await expect(takes.locator(".recipe-step__takes-label")).toHaveText("Takes");
    await expect(takes.locator(".recipe-step__use")).toHaveCount(5);
    await expect(takes).toContainText("8½ oz");
    await expect(takes).toContainText("All-purpose flour");
    // One muted register across the row: a prior output is named like
    // anything else, with no colour of its own.
    const last = page.locator(`${METHOD} > li`).nth(2);
    await expect(last.locator(".recipe-step__use-name")).toHaveText(["Dough", "Glaze"]);
    await expect(page.locator(`${METHOD} .recipe-step__use--output`)).toHaveCount(0);
  });

  test("lists a packed step straight after the step whose column it shares", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const entries = page.locator(`${METHOD} > li`);
    await expect(entries).toHaveCount(3);
    // No nested card and no "meanwhile": the glaze is an ordinary entry,
    // unnumbered because the column's number belongs to the dough.
    await expect(page.locator(`${METHOD} .recipe-step--meanwhile`)).toHaveCount(0);
    await expect(entries.locator("> .recipe-step__ordinal")).toHaveText(["01", "", "02"]);
    await expect(entries.locator(".recipe-step__title")).toHaveText([
      "Dough",
      "Glaze",
      "Bake",
    ]);
  });

  test("carries the step image", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const figure = page.locator(`${METHOD} .recipe-step__figure img`);
    await expect(figure).toHaveCount(1);
    await expect(figure).toHaveAttribute("src", "/img/recipe-fixture-buns-step.png");
    await expect(figure).toBeVisible();
  });
});

test.describe("recipes — a divided output", () => {
  test.use({ javaScriptEnabled: false });

  test("draws the syrup once and rows its second part", async ({ page }) => {
    await page.goto(SHARED_PATH);
    const rows = page.locator(`${SHARED} .recipe-table tbody tr`);
    await expect(rows).toHaveCount(8);
    const names = await rows
      .locator("th .recipe-row__name")
      .evaluateAll((cells) => cells.map((cell) => cell.textContent));
    expect(names).toEqual([
      "Bread flour",
      "Table salt",
      "Unsalted butter",
      "Granulated sugar",
      "Whole milk",
      "Syrup",
      "Unsalted butter",
      "Rolled oats",
    ]);
    await expect(page.locator(`${SHARED} .recipe-row__from`)).toHaveText("from the syrup above");

    const cells = await page
      .locator(`${SHARED} .recipe-table__cell`)
      .evaluateAll((nodes) =>
        nodes.map((cell) => [cell.getAttribute("rowspan"), cell.getAttribute("colspan")]),
      );
    // The crumb is toasted at once and its cell holds three columns until the
    // bake takes it; everything else meets its consumer in the next column.
    expect(cells).toEqual([
      ["5", "1"],
      ["5", "1"],
      ["8", "1"],
      ["2", "1"],
      ["2", "1"],
      ["1", "3"],
    ]);
    const waits = await page
      .locator(`${SHARED} .recipe-table__wait`)
      .evaluateAll((nodes) =>
        nodes.map((cell) => [cell.getAttribute("rowspan"), cell.getAttribute("colspan")]),
      );
    // Only rows that have not come into play yet are hatched: the dough's
    // through column 01, and the held-back glaze's through 01 and 02.
    expect(waits).toEqual([
      ["3", "1"],
      ["2", "2"],
    ]);
    const label = page.locator(`${SHARED} .recipe-table__wait .recipe-table__wait-label`).first();
    await expect(label).toContainText("not yet");
    // The arrow is a drawn icon now, not a text glyph.
    await expect(label.locator(".icon svg")).toHaveCount(1);
    // Left-aligned: the label sits against its cell's leading edge, not its
    // trailing one.
    const gap = await label.evaluate((node) => {
      const cell = node.closest("td")!.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return { lead: box.left - cell.left, trail: cell.right - box.right };
    });
    expect(gap.lead).toBeLessThan(gap.trail);
  });

  test("holds the late glaze back and starts the early crumb at once", async ({ page }) => {
    await page.goto(SHARED_PATH);
    const heads = page.locator(`${SHARED} thead .recipe-table__head`);
    await expect(heads).toHaveCount(4);
    await expect(heads.locator(".recipe-table__ordinal")).toHaveText(["01", "02", "03", "04"]);
    await expect(heads.locator(".recipe-table__step-name")).toHaveText([
      "Syrup",
      "Dough",
      "Proofed",
      "Bake",
    ]);
    // The crumb needs nothing, so it shares the first column; the glaze is
    // `start: late`, so it waits and shares the last column before the bake.
    // Neither is announced in a header — each says who it is from its cell.
    await expect(page.locator(`${SHARED} .recipe-table__parallel`)).toHaveCount(0);
    await expect(page.locator(`${SHARED} .recipe-cell__name`)).toHaveText(["Glaze", "Crumb"]);
  });

  test("rules every stream boundary and keeps the meta line short", async ({ page }) => {
    await page.goto(SHARED_PATH);
    await expect(page.locator(`${SHARED} tbody tr.recipe-table__row--stream`)).toHaveCount(3);
    const meta = page.locator(`${SHARED} .recipe-controls__meta`);
    await expect(meta).toContainText("6 steps");
    await expect(meta).not.toContainText("stream");
  });

  test("lists each packed step after the column it shares, in placement order", async ({
    page,
  }) => {
    await page.goto(SHARED_PATH);
    // The crumb is placed in column 01 and the glaze held back to 03, so the
    // list reads in exactly that order — the two readings never disagree.
    const entries = page.locator(`${SHARED} .recipe-method > li`);
    await expect(entries).toHaveCount(6);
    await expect(entries.locator("> .recipe-step__ordinal")).toHaveText([
      "01",
      "",
      "02",
      "03",
      "",
      "04",
    ]);
    await expect(entries.locator(".recipe-step__title")).toHaveText([
      "Syrup",
      "Crumb",
      "Dough",
      "Proofed",
      "Glaze",
      "Bake",
    ]);
  });

  test("reads the shared density table for a volume with no density of its own", async ({
    page,
  }) => {
    await page.goto(SHARED_PATH);
    const scope = page.locator(`${SHARED} .recipe-table`);
    // 2 cups of bread flour at the table's 0.537 g/ml, 1 cup of whole milk at 1.03.
    await expect(scope.locator(".qty[data-qty-kind='volume']").first()).toContainText("2 cups");
    await expect(scope.locator(".qty[data-qty-kind='volume']").first()).toContainText("254 g");
    await expect(scope.locator(".qty[data-qty-kind='volume']").nth(1)).toContainText("1 cup");
    await expect(scope.locator(".qty[data-qty-kind='volume']").nth(1)).toContainText("244 g");
  });

  test("writes an unmeasurable amount as authored, with nothing to convert", async ({ page }) => {
    await page.goto(SHARED_PATH);
    const free = page.locator(`${SHARED} .recipe-table .qty--free`);
    await expect(free).toHaveCount(1);
    await expect(free).toHaveText("to taste");
    await expect(free).not.toHaveAttribute("data-grams", /./);
  });
});

test.describe("recipes — enhanced", () => {
  test("the unit toggle swaps which system leads", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const recipe = page.locator(RECIPE);
    await recipe.locator("[data-recipe-units-set='metric']").click();
    await expect(recipe).toHaveAttribute("data-recipe-units", "metric");
    await expect(recipe.locator("[data-recipe-units-set='metric']")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(recipe.locator("[data-recipe-units-set='customary']")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    // Both readings stay on the page; only their weight changes, and the
    // method's chips follow the table.
    await expect(page.locator(FLOUR).locator("[data-qty-customary]")).toBeVisible();
    await expect(page.locator(FLOUR).locator("[data-qty-metric]")).toBeVisible();
    await expect(
      page.locator(`${METHOD} .qty[data-grams='240']`).first().locator("[data-qty-metric]"),
    ).toBeVisible();
  });

  test("scaling multiplies the exact values, not the printed ones", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const scale = page.locator(`${RECIPE} [data-recipe-scale]`);
    await scale.fill("8");
    const flour = page.locator(FLOUR);
    await expect(flour.locator("[data-qty-metric]")).toHaveText("480 g");
    await expect(flour.locator("[data-qty-customary]")).toHaveText("1 lb");
    // The milk crosses dimensions on its density, so doubling it doubles the
    // millilitres its customary reading is snapped from.
    const milk = page.locator(`${TABLE} .qty[data-grams='245']`);
    await expect(milk.locator("[data-qty-customary]")).toHaveText("2 cups");
    await expect(milk.locator("[data-qty-metric]")).toHaveText("490 g");
    // The method reads the same numbers the table does.
    await expect(
      page.locator(`${METHOD} .qty[data-grams='240']`).first().locator("[data-qty-customary]"),
    ).toHaveText("1 lb");
  });

  test("scaling multiplies a count, and the weight that rides with it", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const scale = page.locator(`${RECIPE} [data-recipe-scale]`);
    const eggs = page.locator(`${TABLE} .qty--count`).first().locator("[data-qty-customary]");
    const can = page.locator(`${TABLE} .qty--count`).nth(1).locator("[data-qty-customary]");
    await scale.fill("8");
    await expect(eggs).toHaveText("4 eggs");
    await expect(can).toHaveText("2 cans (792 g)");
    // Halving snaps through the same fraction table the measured units use.
    await scale.fill("2");
    await expect(eggs).toHaveText("1 egg");
    await expect(can).toHaveText("½ can (198 g)");
  });

  test("scaling leaves an unmeasurable amount alone", async ({ page }) => {
    await page.goto(SHARED_PATH);
    const free = page.locator(`${SHARED} .recipe-table .qty--free`);
    const butter = page.locator(`${SHARED} .recipe-table .qty[data-grams='170']`);
    await page.locator(`${SHARED} [data-recipe-scale]`).fill("8");
    await expect(butter.locator("[data-qty-metric]")).toHaveText("340 g");
    await expect(free).toHaveText("to taste");
  });

  test("a ticked row keeps its tick across a reload", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const box = page.locator(`${TABLE} input[data-recipe-check='row:flour']`);
    await expect(box).toHaveCount(1);
    await box.check();
    await page.reload();
    await expect(page.locator(`${TABLE} input[data-recipe-check='row:flour']`)).toBeChecked();
    await expect(
      page.locator(`${TABLE} input[data-recipe-check='row:salt']`),
    ).not.toBeChecked();
  });

  test("a step is checked off by its cell", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    const box = page.locator(`${TABLE} input[data-recipe-check='step:dough']`);
    await expect(box).toHaveCount(1);
    // The whole cell is the affordance: clicking its instruction ticks it.
    await page.locator(`${TABLE} .recipe-table__cell .recipe-cell__do`).first().click();
    await expect(box).toBeChecked();
    await page.reload();
    await expect(page.locator(`${TABLE} input[data-recipe-check='step:dough']`)).toBeChecked();
  });

  test("the listing streams recipes with the finished dish as the thumb", async ({ page }) => {
    await page.goto("/recipes");
    await expect(page.locator("h1.index-header__title")).toHaveText("Recipes");
    const row = page.locator(`.index-list .index-row[href='${RECIPE_PATH}']`);
    await expect(row).toHaveCount(1);
    await expect(row.locator(".index-thumb img")).toHaveAttribute(
      "src",
      "/img/recipe-fixture-buns.png",
    );
    await expect(row.locator(".index-row__dek")).toHaveText("8 buns");
    // The one without a dish photo keeps the stripe placeholder and the row height.
    await expect(
      page.locator(`.index-list .index-row[href='${SHARED_PATH}'] .index-thumb__placeholder`),
    ).toHaveCount(1);
  });

  test("the recipe page renders through the shared post pipeline", async ({ page }) => {
    await page.goto(RECIPE_PATH);
    await expect(page.locator("h1.post-plate__title")).toHaveText("Sticky Milk Buns");
    await expect(page.locator("a.post-plate__type")).toHaveAttribute("href", "/recipes");
    await expect(page.locator(".post-plate__hero img")).toHaveAttribute(
      "src",
      "/img/recipe-fixture-buns.png",
    );
    await expect(page.locator("body[data-garden]")).toHaveCount(1);
    await expect(
      page.locator("a.garden-link[href='/guide/mini-posts-parse-env-rust']"),
    ).toBeVisible();
    await expect(
      page.locator(".backlinks a.backlinks__title[href='/enchiridion/fixture-note']"),
    ).toBeVisible();
  });
});
