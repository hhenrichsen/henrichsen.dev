import { describe, expect, it } from "vitest";
import { relativeDateText } from "../src/util/relativeDate";

const NOW = new Date("2026-08-29T15:00:00Z");
const daysAgo = (n: number) => new Date(Date.UTC(2026, 7, 29 - n));

describe("relativeDateText", () => {
  it("same day reads as today, regardless of time of day", () => {
    expect(relativeDateText(NOW, new Date("2026-08-29T00:00:00Z"))).toBe("today");
  });

  it("stays in days under the week threshold", () => {
    expect(relativeDateText(NOW, daysAgo(1))).toBe("yesterday");
    expect(relativeDateText(NOW, daysAgo(6))).toBe("6 days ago");
  });

  it("switches to weeks at 7 days and beyond", () => {
    expect(relativeDateText(NOW, daysAgo(7))).toBe("last week");
    expect(relativeDateText(NOW, daysAgo(29))).toBe("4 weeks ago");
  });

  it("switches to months at 30 days and beyond", () => {
    expect(relativeDateText(NOW, daysAgo(30))).toBe("last month");
    expect(relativeDateText(NOW, daysAgo(364))).toBe("12 months ago");
  });

  it("switches to years at 365 days and beyond", () => {
    expect(relativeDateText(NOW, daysAgo(365))).toBe("last year");
    expect(relativeDateText(NOW, daysAgo(800))).toBe("2 years ago");
  });

  it("is stable against future dates too, not just the past", () => {
    expect(relativeDateText(NOW, new Date(Date.UTC(2026, 8, 3)))).toBe("in 5 days");
  });
});
