import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ICON_DIR, ICON_MODULE, iconNames, renderModule } from "../scripts/build-icons";
import { ICONS, type IconName } from "../src/icons";

describe("icons", () => {
  it("keeps the generated module in step with the svg files", () => {
    expect(readFileSync(ICON_MODULE, "utf8")).toBe(renderModule());
  });

  it("draws every icon in currentColor", () => {
    for (const name of iconNames()) {
      const svg = readFileSync(join(ICON_DIR, `${name}.svg`), "utf8");
      expect(svg, name).not.toMatch(/(?:stroke|fill)="(?:#[0-9a-fA-F]{3,8}|black)"/);
      expect(svg, name).toContain('stroke="currentColor"');
    }
  });

  it("sizes every icon from its viewBox alone", () => {
    for (const name of iconNames()) {
      const root = readFileSync(join(ICON_DIR, `${name}.svg`), "utf8").match(/^<svg [^>]*>/)![0];
      expect(root, name).toContain('viewBox="0 0 12 12"');
      expect(root, name).not.toMatch(/\swidth=/);
      expect(root, name).not.toMatch(/\sheight=/);
    }
  });

  it("ships every icon inline, with nothing left to fetch", () => {
    for (const [name, svg] of Object.entries(ICONS)) {
      expect(svg, name).toMatch(/^<svg /);
      expect(svg, name).not.toMatch(/(?:href|src|url\()/);
    }
  });

  it("exports one constant per file", () => {
    expect(Object.keys(ICONS).sort()).toEqual(iconNames());
    const missing = iconNames().filter((name) => !ICONS[name as IconName]);
    expect(missing).toEqual([]);
  });
});
