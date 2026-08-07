import { test, expect } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

// Owner correction round: the site is NOT full width — index/home content
// centers in a wide container (wider than the mocks' 1120px floor, never
// edge to edge, never left-aligned); post articles center their own
// (narrower) plate+body+rail composition the same way. Only the header and
// footer BANDS stay full-bleed; their inner row centers like everything
// else.
const WIDE_VIEWPORT = { width: 1600, height: 900 };

test.describe("width model — centered container on a wide viewport", () => {
  test.use({ viewport: WIDE_VIEWPORT });

  test("the shell (index/home content) centers in a container wider than 1120px but narrower than the viewport", async ({
    page,
  }) => {
    await page.goto("/");
    const shellBox = await page.locator(".shell").boundingBox();
    expect(shellBox).not.toBeNull();
    expect(shellBox!.width).toBeGreaterThan(1120);
    expect(shellBox!.width).toBeLessThan(WIDE_VIEWPORT.width);

    const leftGutter = shellBox!.x;
    const rightGutter = WIDE_VIEWPORT.width - (shellBox!.x + shellBox!.width);
    expect(Math.abs(leftGutter - rightGutter)).toBeLessThanOrEqual(1);
  });

  test("the header's inner row centers in the same container width, inside a full-bleed band", async ({
    page,
  }) => {
    await page.goto("/");
    const bandBox = await page.locator(".shell-header").boundingBox();
    const innerBox = await page.locator(".shell-header__inner").boundingBox();
    expect(bandBox).not.toBeNull();
    expect(innerBox).not.toBeNull();

    // The band is still full-bleed...
    expect(bandBox!.width).toBeCloseTo(WIDE_VIEWPORT.width, 0);
    // ...but its content row is the same centered container as .shell, not
    // stretched to match the band.
    const shellBox = await page.locator(".shell").boundingBox();
    expect(innerBox!.width).toBeCloseTo(shellBox!.width, 0);
    expect(innerBox!.x).toBeCloseTo(shellBox!.x, 0);
  });

  test("the footer's inner row centers the same way, inside its own full-bleed band", async ({
    page,
  }) => {
    await page.goto("/");
    const bandBox = await page.locator(".shell-footer").boundingBox();
    const innerBox = await page.locator(".shell-footer__inner").boundingBox();
    const shellBox = await page.locator(".shell").boundingBox();
    expect(bandBox!.width).toBeCloseTo(WIDE_VIEWPORT.width, 0);
    expect(innerBox!.width).toBeCloseTo(shellBox!.width, 0);
  });

  test("a post's plate and body center as one composition — same width, same left edge", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const plateBox = await page.locator(".post-plate__inner").boundingBox();
    const bodyBox = await page.locator(".post-body__inner").boundingBox();
    expect(plateBox).not.toBeNull();
    expect(bodyBox).not.toBeNull();
    expect(plateBox!.width).toBeCloseTo(bodyBox!.width, 0);
    expect(plateBox!.x).toBeCloseTo(bodyBox!.x, 0);

    // And the composition itself is centered in the viewport, not just
    // centered inside an already-off-center .shell.
    const leftGutter = plateBox!.x;
    const rightGutter = WIDE_VIEWPORT.width - (plateBox!.x + plateBox!.width);
    expect(Math.abs(leftGutter - rightGutter)).toBeLessThanOrEqual(1);
  });

  test("the rail sits flush against the centered content's left edge, no trailing empty gutter track", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const railBox = await page.locator(".seam-rail").boundingBox();
    const contentBox = await page.locator(".e-content").boundingBox();
    expect(railBox).not.toBeNull();
    expect(contentBox).not.toBeNull();
    // Rail's right edge meets content's left edge (modulo the border/padding
    // gap Post.astro adds), not floating apart with dead space anywhere.
    expect(contentBox!.x - (railBox!.x + railBox!.width)).toBeLessThan(80);
  });
});
