/** Whole calendar days between two UTC midnights — ignores time of day. */
function utcMidnight(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

interface RelativeUnit {
  /** This unit applies while the day distance is under this bound. */
  under: number;
  divisor: number;
  unit: Intl.RelativeTimeFormatUnit;
}

const UNITS: RelativeUnit[] = [
  { under: 7, divisor: 1, unit: "day" },
  { under: 30, divisor: 7, unit: "week" },
  { under: 365, divisor: 30, unit: "month" },
  { under: Infinity, divisor: 365, unit: "year" },
];

const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "3 days ago", "today", "2 months ago" — day-granular, no live ticking. */
export function relativeDateText(now: Date, target: Date): string {
  const days = Math.round((utcMidnight(target) - utcMidnight(now)) / 86_400_000);
  const { divisor, unit } = UNITS.find((u) => Math.abs(days) < u.under) ?? UNITS[UNITS.length - 1];
  return formatter.format(Math.round(days / divisor), unit);
}
