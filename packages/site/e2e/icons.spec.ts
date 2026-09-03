import { test, expect } from "@playwright/test";

// Every chrome icon is one Nucleo SVG inlined at build time (src/icons, and
// the plugins the site hands them to). Nothing here may cost a request, and
// every one draws in the control's own colour.
const TOUR_PATH = "/guide/code-tour-demo";
const DECK_PATH = "/lecture/demo/slides-kitchen-sink/slides";

test.describe("icons", () => {
  test("the tour's arrows are inline SVG in the served HTML", async ({ request }) => {
    const html = await (await request.get(TOUR_PATH)).text();
    expect(html).toContain('data-tour-prev aria-label="Previous step"');
    expect(html).toContain('data-tour-next aria-label="Next step"');
    expect(html).toContain('<span class="icon" aria-hidden="true"><svg');
    expect(html).toContain("currentColor");
  });

  test("no icon costs a request", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (r) => asked.push(r.url()));
    await page.goto(TOUR_PATH);
    await expect(page.locator(".code-tour__prev .icon svg")).toHaveCount(1);
    expect(asked.filter((url) => /\.svg(\?|$)/.test(url))).toEqual([]);
  });

  test("a swapped control keeps its accessible name", async ({ page }) => {
    await page.goto(TOUR_PATH);
    await expect(page.getByRole("button", { name: "Next step" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous step" })).toBeVisible();
    // The picture is decoration; only the control is named.
    await expect(page.locator(".code-tour__next .icon")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  // Every icon draws in currentColor, so the control alone decides its
  // colour — including on the deck, where the same button is staged over
  // both the light and the dark ground.
  test("an icon takes the colour of the control it sits in", async ({ page }) => {
    await page.goto(DECK_PATH);
    const svg = page.locator(".deck__present .icon svg").first();
    const stroke = () =>
      svg.evaluate((el) => getComputedStyle(el.querySelector("*")!).stroke);
    const before = await stroke();
    await page.evaluate(() => {
      document.querySelector<HTMLElement>(".deck__present")!.style.color = "rgb(1, 2, 3)";
    });
    await expect.poll(stroke).toBe("rgb(1, 2, 3)");
    expect(before).not.toBe("rgb(1, 2, 3)");
  });

  // A code plate pins its own dark ground whatever the page does; the deck
  // does not, so its rail is where a theme flip has to show.
  test("an icon follows the theme flip on a control the theme reaches", async ({
    page,
  }) => {
    await page.goto(DECK_PATH);
    const svg = page.locator(".deck__present .icon svg").first();
    const stroke = () =>
      svg.evaluate((el) => getComputedStyle(el.querySelector("*")!).stroke);
    const before = await stroke();
    // The same two marks the pre-paint theme script sets, flipped to
    // whichever theme the browser did not start in.
    await page.evaluate(() => {
      const root = document.documentElement;
      const toLatte = !root.classList.contains("light");
      root.classList.toggle("light", toLatte);
      root.dataset.theme = toLatte ? "catppuccin-latte" : "catppuccin-mocha";
    });
    await expect.poll(stroke).not.toBe(before);
  });

  test("the deck's rail controls carry icons with no JS at all", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(DECK_PATH);
    await expect(page.locator(".deck__present .icon svg")).toHaveCount(1);
    await expect(page.locator(".deck__fullscreen .icon svg")).toHaveCount(1);
    await context.close();
  });
});
