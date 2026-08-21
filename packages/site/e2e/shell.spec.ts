import { test, expect } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

const MOCHA_MANTLE = "rgb(24, 24, 37)";
const LATTE_MANTLE = "rgb(230, 233, 239)";
const MOCHA_CRUST = "rgb(17, 17, 27)";

test.describe("shell header — theme default and toggle", () => {
  test("first visit with OS dark (or no) preference gets Mocha, unpersisted", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    expect(
      await page.evaluate(() => document.documentElement.classList.contains("light")),
    ).toBe(false);
    await expect(page.locator("html")).toHaveCSS("background-color", MOCHA_MANTLE);
    // OS-derived defaults keep following the OS; only explicit toggles persist.
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBeNull();
  });

  test("first visit with OS light preference gets Latte, unpersisted", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    expect(
      await page.evaluate(() => document.documentElement.classList.contains("light")),
    ).toBe(true);
    await expect(page.locator("html")).toHaveCSS("background-color", LATTE_MANTLE);
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBeNull();
  });

  test("a legacy stored value is normalized and keeps its meaning", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    expect(
      await page.evaluate(() => document.documentElement.classList.contains("light")),
    ).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("mocha");
  });

  test("toggling switches to Latte and persists across reload and client-side nav", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    const toggle = page.locator("[data-theme-toggle]");
    await toggle.click();

    await expect(page.locator("html")).toHaveCSS("background-color", LATTE_MANTLE);
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("latte");
    await expect(toggle).toHaveAttribute("aria-label", "Switch to mocha");

    await page.reload();
    await expect(page.locator("html")).toHaveCSS("background-color", LATTE_MANTLE);
    expect(
      await page.evaluate(() => document.documentElement.classList.contains("light")),
    ).toBe(true);

    await page.locator('a[href="/blog"]').first().click();
    await page.waitForURL("**/blog");
    await expect(page.locator("html")).toHaveCSS("background-color", LATTE_MANTLE);
  });

  test("code-shell frames stay Mocha-dark even after switching to Latte", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(DEMO_PATH);
    await page.locator("[data-theme-toggle]").click();
    await expect(page.locator("html")).toHaveCSS("background-color", LATTE_MANTLE);

    const frame = page.locator(".code-shell").first();
    await expect(frame).toHaveCSS("background-color", MOCHA_CRUST);
  });
});

test.describe("shell header — command typewriter", () => {
  test("the prompt renders the right server-rendered command per page type", async ({
    page,
  }) => {
    await page.goto("/blog");
    await expect(page.locator("[data-header-cmd]")).toHaveText("ls blog/");

    await page.goto(DEMO_PATH);
    await expect(page.locator("[data-header-cmd]")).toHaveText(
      "cat blog/2026/code-frames-demo.md",
    );
  });

  test("a client-side navigation settles the prompt on the new page's command", async ({
    page,
  }) => {
    await page.goto("/blog");
    await expect(page.locator("[data-header-cmd]")).toHaveText("ls blog/");

    await page
      .locator('a[href="/blog/2025/building-a-new-site-in-may"]')
      .click();
    await page.waitForURL("**/blog/2025/building-a-new-site-in-may");

    await expect(page.locator("[data-header-cmd]")).toHaveText(
      "cat blog/2025/building-a-new-site-in-may.md",
      { timeout: 5000 },
    );
  });

  test("the prompt cell opens the search overlay instead of navigating (JS on)", async ({
    page,
  }) => {
    // Behavior changed with the search overlay (phase 5 run C): the prompt
    // cell's /search href is now a no-JS fallback only — with JS on, a click
    // preventDefaults the navigation and opens the overlay in place. Direct
    // navigation to /search (the no-JS path) is covered in search-overlay.spec.ts.
    await page.goto("/");
    await page.locator(".shell-header__prompt").click();
    await expect(page.locator(".shell-header")).toHaveClass(/shell-header--searching/);
    await expect(page).toHaveURL(/\/$/);
  });

  test("the search input's text is at least 16px, so iOS doesn't zoom the layout on focus", async ({
    page,
  }) => {
    // Below 16px, Safari zooms the whole page when the input takes focus and
    // stays zoomed after the overlay closes. The resting prompt beside it is
    // free to stay smaller — only the focused input has the floor.
    await page.goto("/");
    await page.locator(".shell-header__prompt").click();
    const input = page.locator(".shell-header__search-input");
    await expect(input).toBeFocused();
    const fontSize = await input.evaluate((el) =>
      parseFloat(getComputedStyle(el).fontSize),
    );
    expect(fontSize).toBeGreaterThanOrEqual(16);
  });

  test("the larger input still leaves the searching header intact at 390px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto("/");
    await page.locator(".shell-header__prompt").click();
    const input = page.locator(".shell-header__search-input");
    await expect(input).toBeVisible();

    const inputBox = (await input.boundingBox())!;
    const headerBox = (await page.locator(".shell-header").boundingBox())!;
    // The input stays inside the band it belongs to, and the ESC chip beside
    // it doesn't get pushed off the row.
    expect(inputBox.x).toBeGreaterThanOrEqual(headerBox.x - 1);
    expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(
      headerBox.x + headerBox.width + 1,
    );
    const escBox = (await page.locator(".shell-header__esc-chip").boundingBox())!;
    expect(escBox.x + escBox.width).toBeLessThanOrEqual(
      headerBox.x + headerBox.width + 1,
    );
  });
});

test.describe("shell header — reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("a client-side navigation swaps the prompt text with no intermediate states", async ({
    page,
  }) => {
    await page.goto("/blog");
    await expect(page.locator("[data-header-cmd]")).toHaveText("ls blog/");

    await page
      .locator('a[href="/blog/2025/building-a-new-site-in-may"]')
      .click();
    await page.waitForURL("**/blog/2025/building-a-new-site-in-may");

    // Reduced motion swaps textContent synchronously on astro:after-swap —
    // there is no in-between backspacing/typing frame to observe, so the
    // final string should already be in place with no settle wait needed
    // beyond letting the swap event fire.
    await expect(page.locator("[data-header-cmd]")).toHaveText(
      "cat blog/2025/building-a-new-site-in-may.md",
      { timeout: 1000 },
    );
    await page.waitForTimeout(200);
    await expect(page.locator("[data-header-cmd]")).toHaveText(
      "cat blog/2025/building-a-new-site-in-may.md",
    );
  });
});
