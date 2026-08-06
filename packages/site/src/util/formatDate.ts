/** Absolute date as `yyyy.mm.dd`, UTC-normalized like Date.astro's parsing. */
export function formatDotDate(date: Date): string {
  return date.toISOString().split("T")[0].replaceAll("-", ".");
}

/** Month/day only (`mm.dd`), for "updated" annotations next to a full date. */
export function formatMonthDay(date: Date): string {
  return formatDotDate(date).slice(5);
}
