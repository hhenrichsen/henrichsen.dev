import { test, expect, type Locator, type Page } from "@playwright/test";
import { DEMO_PATH, motionCanvasFigures } from "./helpers";

async function assertLabelsAlignWithSegments(figure: Locator): Promise<void> {
  const segments = figure.locator(".mc-segment");
  const rails = figure.locator(".mc-segment-rail");
  const labels = figure.locator(".mc-segment-label");
  const segmentCount = await segments.count();
  expect(await labels.count()).toBe(segmentCount);

  for (let i = 0; i < segmentCount; i++) {
    const segBox = await segments.nth(i).boundingBox();
    const railBox = await rails.nth(i).boundingBox();
    const labelBox = await labels.nth(i).boundingBox();
    if (!segBox || !railBox || !labelBox) {
      throw new Error(`segment/rail/label ${i}: missing bounding box`);
    }
    const segCenter = segBox.x + segBox.width / 2;
    const labelCenter = labelBox.x + labelBox.width / 2;
    expect(Math.abs(segCenter - labelCenter)).toBeLessThanOrEqual(3);

    // Labels belong to the bar row: tight under the visible rail, not a
    // detached row below the 44px hit boxes (the regression this pins).
    const gapBelowRail = labelBox.y - (railBox.y + railBox.height);
    expect(gapBelowRail).toBeGreaterThanOrEqual(0);
    expect(gapBelowRail).toBeLessThanOrEqual(12);
  }
}

// The slide scene ("Example Presentation") is always the first figure on the
// demo page — see code-frames-demo.mdx.
function slideFigure(page: Page): Locator {
  return motionCanvasFigures(page).first();
}

test("clicking a non-adjacent segment seeks and resumes directly onto it; next() settles after its own gate resolves", async ({
  page,
}) => {
  await page.goto(DEMO_PATH);
  const figure = slideFigure(page);
  await figure.locator(".mc-poster").click();

  const controls = figure.locator("mc-slide-controls");
  const segments = controls.locator(".mc-segment");
  await expect(segments).toHaveCount(3, { timeout: 10000 });

  // Segments are [Start, Fill, End]. Clicking End (index 2) from Start
  // (index 0) is not an adjacent (+1) navigation, so onNavigate takes the
  // direct seekToSlide().then(resumeSlide(), setActive(target)) path — the
  // active class lands on the clicked segment itself, no intermediate state.
  await segments.nth(2).click();
  await expect(segments.nth(2)).toHaveClass(/mc-segment-active/, { timeout: 10000 });

  // prev() from End -> Fill is likewise non-adjacent (index 1 vs current+1
  // index 3), so it also seeks and resumes directly.
  const prevBtn = controls.locator('.mc-ctrl-btn[aria-label="Previous slide"]');
  await prevBtn.click();
  await expect(segments.nth(1)).toHaveClass(/mc-segment-active/, { timeout: 10000 });

  // Scene is running once landed on Fill: aria-valuenow should keep advancing.
  const valueOnFill = await segments.nth(1).getAttribute("aria-valuenow");
  await expect
    .poll(() => segments.nth(1).getAttribute("aria-valuenow"), { timeout: 3000 })
    .not.toBe(valueOnFill);

  // next() always requests activeIndex + 1, i.e. the adjacent case: it marks
  // the following segment "waiting" and only actually advances once the
  // presenter's onRender loop sees the scene reach its own beginSlide() gate
  // (see runtime.ts's pendingAdvance handling) — the active class stays on
  // Fill in the interim. That intermediate waiting-at-gate state is expected
  // behavior, not asserted here; only the eventual settle onto End is.
  const nextBtn = controls.locator('.mc-ctrl-btn[aria-label="Next slide"]');
  await nextBtn.click();
  await expect(segments.nth(2)).toHaveClass(/mc-segment-active/, { timeout: 15000 });
});

test("segment labels stay centered under their segments in the static chrome", async ({
  page,
}) => {
  await page.goto(DEMO_PATH);
  await assertLabelsAlignWithSegments(slideFigure(page));
});

test("segment labels stay centered under their segments once hydrated", async ({ page }) => {
  await page.goto(DEMO_PATH);
  const figure = slideFigure(page);
  await figure.locator(".mc-poster").click();
  await expect(figure.locator("mc-slide-controls .mc-segment")).toHaveCount(3, {
    timeout: 10000,
  });
  await assertLabelsAlignWithSegments(figure);
});
