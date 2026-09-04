import { test } from "@playwright/test";
import { DEMO_PATH, expectNoHorizontalScroll } from "./helpers";

// One page per layout family that has produced a sideways-scrolling body:
// prose with unbreakable runs (bare URLs, package paths), the fiddle frame's
// fixed-size chrome, the kitchen-sink notes page's every-block-kind mix, the
// index grid, a guide with a code tour, the recipe table, which is wider
// than any phone and has to scroll inside its own region, and a page whose
// prose carries a long inline formula — KaTeX renders one as a single
// shrink-to-fit box that has to stay inside the measure.
const PAGES: Record<string, string> = {
  recipe: "/recipes/sticky-milk-buns",
  "lecture notes": "/lecture/sb03/lecture-09---frontend",
  "fiddle post": DEMO_PATH,
  "kitchen-sink notes": "/lecture/demo/slides-kitchen-sink",
  "footnote forms": "/lecture/sb04/02-footnote-forms",
  homepage: "/",
  guide: "/guide/code-tour-demo",
  about: "/about",
};

// iPhone SE, iPhone XR, tablet portrait, and the last width before the
// desktop rail grid takes over.
const WIDTHS = [375, 414, 768, 1024];

test.describe("the page body never scrolls horizontally", () => {
  for (const [name, path] of Object.entries(PAGES)) {
    test(`${name} holds the viewport at every mobile and tablet width`, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        await expectNoHorizontalScroll(page, path);
      }
    });
  }
});
