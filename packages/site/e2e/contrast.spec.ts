import { test, expect, type Page } from "@playwright/test";
import { DEMO_PATH } from "./helpers";

// Latte's raw accents are 2.3:1 (yellow), 2.6:1 (peach) and 3.0:1 (green)
// against its own base — fine as decoration, under the floor as text. The
// light theme therefore carries darkened --*-text roles for the uses that
// set type in an accent. These tests are the guard on that: the roles have
// to keep clearing 4.5:1, and the call sites have to keep consuming them
// rather than drifting back to the raw accent.
const TEXT_ROLES = ["--yellow-text", "--peach-text", "--green-text", "--mauve-text"];
const GROUNDS = ["--base", "--mantle", "--crust"];
const FLOOR = 4.5;

/** Resolves a CSS custom property to the rgb() string the browser computes. */
function resolveRole(page: Page, role: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, role);
}

test.describe("Latte accent text roles — contrast floor", () => {
  test.use({ colorScheme: "light" });

  test("every darkened text role clears 4.5:1 on base, mantle and crust", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/light/);

    const table = await page.evaluate(
      ({ roles, grounds }) => {
        // Any CSS colour — var(), color-mix(), whatever form the browser
        // hands back — resolves to sRGB bytes by painting a single pixel.
        const paint = (value: string): number[] => {
          const canvas = document.createElement("canvas");
          canvas.width = 1;
          canvas.height = 1;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#000";
          ctx.fillStyle = value;
          ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          return [d[0]!, d[1]!, d[2]!];
        };
        const resolve = (expr: string): number[] => {
          const probe = document.createElement("span");
          probe.style.color = expr;
          document.body.appendChild(probe);
          const value = getComputedStyle(probe).color;
          probe.remove();
          return paint(value);
        };
        const luminance = (rgb: number[]): number => {
          const f = (c: number) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!);
        };
        const ratio = (a: number[], b: number[]): number => {
          const pair = [luminance(a), luminance(b)].sort((x, y) => y - x);
          return (pair[0]! + 0.05) / (pair[1]! + 0.05);
        };

        const out: Record<string, Record<string, number>> = {};
        for (const role of roles) {
          const fg = resolve(`var(${role})`);
          const row: Record<string, number> = {};
          for (const ground of grounds) {
            row[ground] = ratio(fg, resolve(`var(${ground})`));
          }
          out[role] = row;
        }
        return out;
      },
      { roles: TEXT_ROLES, grounds: GROUNDS },
    );

    for (const role of TEXT_ROLES) {
      for (const ground of GROUNDS) {
        const measured = table[role]![ground]!;
        expect(measured, `${role} on ${ground} = ${measured.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          FLOOR,
        );
      }
    }
  });

  test("search result highlights clear the floor on their own tinted ground", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/light/);

    // A <mark> paints a 22% wash of the raw accent over the row it sits in,
    // so its text is not on --base — it's on a warmer, darker ground, and an
    // active row's is darker still. This is the tightest ground the yellow
    // role has to clear, and the reason it runs darker than peach and green.
    const measured = await page.evaluate(() => {
      const paint = (value: string): number[] => {
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#000";
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        return [d[0]!, d[1]!, d[2]!];
      };
      const resolve = (expr: string): number[] => {
        const probe = document.createElement("span");
        probe.style.color = expr;
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return paint(value);
      };
      const luminance = (rgb: number[]): number => {
        const f = (c: number) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!);
      };
      const ratio = (a: number[], b: number[]): number => {
        const pair = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (pair[0]! + 0.05) / (pair[1]! + 0.05);
      };

      const fg = resolve("var(--yellow-text)");
      // The row backgrounds a mark can land on: a resting row inherits the
      // panel's --base, an arrowed-to row paints --mantle.
      // The stylesheet paints `color-mix(in srgb, var(--yellow) 22%,
      // transparent)`; composited over an opaque ground that is the same
      // colour as mixing 22% of the accent into the ground directly.
      return ["--base", "--mantle"].map((ground) =>
        ratio(fg, resolve(`color-mix(in srgb, var(--yellow) 22%, var(${ground}))`)),
      );
    });

    for (const value of measured) {
      expect(value, `mark text on its tinted ground = ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(
        FLOOR,
      );
    }
  });

  test("the pinned-dark regions reset the roles instead of inheriting the darkened ones", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/light/);

    // A Mocha-pinned island inside the light theme has to hand back Mocha's
    // own accents; inheriting the Latte-darkened role would paint dark amber
    // on a dark crust.
    const [rootRole, pinnedRole] = await page.evaluate(() => {
      const read = (host: HTMLElement) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--yellow-text)";
        host.appendChild(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const island = document.createElement("div");
      island.className = "ctp-mocha-override";
      document.body.appendChild(island);
      const result = [read(document.body), read(island)];
      island.remove();
      return result;
    });

    expect(rootRole).not.toBe(pinnedRole);
  });
});

test.describe("Latte accent text roles — call sites", () => {
  test.use({ colorScheme: "light" });

  test("the home door's ALL link uses the green text role", async ({ page }) => {
    await page.goto("/");
    const expected = await resolveRole(page, "--green-text");
    const actual = await page
      .locator(".door__all")
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    expect(actual).toBe(expected);
  });

  test("figure numbers use the peach text role", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const expected = await resolveRole(page, "--peach-text");

    const figureNumber = page.locator(".figure-number").first();
    await expect(figureNumber).not.toHaveCount(0);
    expect(await figureNumber.evaluate((el) => getComputedStyle(el).color)).toBe(
      expected,
    );
  });

  test("the seam rail's current heading uses the yellow text role", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await page.locator(".seam-rail.is-ready").waitFor();
    const expected = await resolveRole(page, "--yellow-text");

    // Scroll-spy triggers on a 150px line from the viewport top — same setup
    // seam-rail.spec.ts uses to make one heading unambiguously current.
    const heading = page.locator("h2", { hasText: "Heading hierarchy" }).first();
    await heading.evaluate((el) => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top - 100);
    });

    const current = page
      .locator(".seam-rail__panel .seam-rail__link", { hasText: "Heading hierarchy" })
      .first();
    await expect(current).toHaveAttribute("data-state", "current");
    expect(await current.evaluate((el) => getComputedStyle(el).color)).toBe(expected);
  });
});
