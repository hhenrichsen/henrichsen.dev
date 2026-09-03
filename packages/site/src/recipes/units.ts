// Kitchen unit tables, parsing, conversion and fraction snapping. Pure: the
// build resolves quantities with it, and the browser re-formats scaled ones
// with the same code, so a doubled recipe reads the way the page shipped.

export type Dimension = "mass" | "volume";

export interface UnitDef {
  dimension: Dimension;
  /** Grams for a mass unit, millilitres for a volume unit. */
  base: number;
}

/** US customary volumes; mass is the international avoirdupois pound. */
export const UNITS = {
  g: { dimension: "mass", base: 1 },
  kg: { dimension: "mass", base: 1000 },
  oz: { dimension: "mass", base: 28.349523125 },
  lb: { dimension: "mass", base: 453.59237 },
  ml: { dimension: "volume", base: 1 },
  l: { dimension: "volume", base: 1000 },
  tsp: { dimension: "volume", base: 4.92892159375 },
  tbsp: { dimension: "volume", base: 14.78676478125 },
  "fl oz": { dimension: "volume", base: 29.5735295625 },
  cup: { dimension: "volume", base: 236.5882365 },
  pint: { dimension: "volume", base: 473.176473 },
  quart: { dimension: "volume", base: 946.352946 },
} as const satisfies Record<string, UnitDef>;

export type UnitName = keyof typeof UNITS;

// Single-letter forms (t, T, c) are left out: they are ambiguous in prose and
// a misread teaspoon is a ruined dish.
const ALIASES: Record<string, UnitName> = {
  g: "g",
  gram: "g",
  grams: "g",
  gramme: "g",
  grammes: "g",
  kg: "kg",
  kilogram: "kg",
  kilograms: "kg",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
  ml: "ml",
  milliliter: "ml",
  milliliters: "ml",
  millilitre: "ml",
  millilitres: "ml",
  l: "l",
  liter: "l",
  liters: "l",
  litre: "l",
  litres: "l",
  tsp: "tsp",
  tsps: "tsp",
  teaspoon: "tsp",
  teaspoons: "tsp",
  tbsp: "tbsp",
  tbsps: "tbsp",
  tablespoon: "tbsp",
  tablespoons: "tbsp",
  "fl oz": "fl oz",
  floz: "fl oz",
  "fluid ounce": "fl oz",
  "fluid ounces": "fl oz",
  cup: "cup",
  cups: "cup",
  pint: "pint",
  pints: "pint",
  pt: "pint",
  quart: "quart",
  quarts: "quart",
  qt: "quart",
};

export const UNIT_ALIASES: readonly string[] = Object.keys(ALIASES);

/** Raised for anything a recipe author has to fix; the build stops on it. */
export class RecipeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecipeError";
  }
}

const VULGAR: Record<string, number> = {
  "½": 1 / 2,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "¼": 1 / 4,
  "¾": 3 / 4,
  "⅕": 1 / 5,
  "⅖": 2 / 5,
  "⅗": 3 / 5,
  "⅘": 4 / 5,
  "⅙": 1 / 6,
  "⅚": 5 / 6,
  "⅛": 1 / 8,
  "⅜": 3 / 8,
  "⅝": 5 / 8,
  "⅞": 7 / 8,
};

const GLYPHS: Record<string, string> = {
  "1/2": "½",
  "1/3": "⅓",
  "2/3": "⅔",
  "1/4": "¼",
  "3/4": "¾",
  "1/8": "⅛",
  "3/8": "⅜",
  "5/8": "⅝",
  "7/8": "⅞",
};

export interface ParsedQuantity {
  value: number;
  unit: UnitName;
}

function numberFromToken(token: string): number | undefined {
  if (/^\d+(\.\d+)?$/.test(token)) return Number(token);
  const mixed = /^(\d+)?([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])$/.exec(token);
  if (mixed) return (mixed[1] ? Number(mixed[1]) : 0) + VULGAR[mixed[2]!]!;
  const ratio = /^(\d+)\s*\/\s*(\d+)$/.exec(token);
  if (ratio) {
    const denominator = Number(ratio[2]);
    if (denominator === 0) return undefined;
    return Number(ratio[1]) / denominator;
  }
  return undefined;
}

/**
 * Reads an authored customary string: "2 cups", "1 1/2 tbsp", "1½ cups",
 * "8 oz". A whole number and one fraction may be combined; the rest is the
 * unit name.
 */
export function parseCustomary(text: string, where: string): ParsedQuantity {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  let value: number | undefined;
  let index = 0;
  while (index < tokens.length) {
    const part = numberFromToken(tokens[index]!);
    if (part === undefined) break;
    value = (value ?? 0) + part;
    index += 1;
  }
  const unitText = tokens
    .slice(index)
    .join(" ")
    .toLowerCase()
    .replace(/\.$/, "");
  if (value === undefined) {
    throw new RecipeError(`${where}: "${text}" has no quantity to read.`);
  }
  const unit = ALIASES[unitText];
  if (!unit) {
    throw new RecipeError(
      `${where}: "${text}" uses the unknown unit "${unitText || "(none)"}". Known units: ${UNIT_ALIASES.join(", ")}.`,
    );
  }
  return { value, unit };
}

/** The quantity in grams or millilitres, per its unit's dimension. */
export function toBase(quantity: ParsedQuantity): number {
  return quantity.value * UNITS[quantity.unit].base;
}

interface Rung {
  unit: UnitName;
  /** Smallest amount (base units) that still reads well in this unit. */
  min: number;
  /** Fraction denominators a cook's measuring set actually offers. */
  denominators: number[];
}

/**
 * Snapping ladders. The first rung whose `min` the amount clears wins, and
 * the value snaps to the nearest multiple of 1/d for any listed d:
 *
 *   volume  ≥ ¼ cup   → cup,  quarters and thirds (¼ ⅓ ½ ⅔ ¾ …)
 *           ≥ 1 tbsp  → tbsp, halves
 *           otherwise → tsp,  eighths
 *   mass    ≥ 1 lb    → lb,   quarters
 *           otherwise → oz,   quarters
 */
const VOLUME_LADDER: Rung[] = [
  { unit: "cup", min: UNITS.cup.base / 4, denominators: [4, 3] },
  { unit: "tbsp", min: UNITS.tbsp.base, denominators: [2] },
  { unit: "tsp", min: 0, denominators: [8] },
];

const MASS_LADDER: Rung[] = [
  { unit: "lb", min: UNITS.lb.base, denominators: [4] },
  { unit: "oz", min: 0, denominators: [4] },
];

export interface SnappedQuantity extends SnappedFraction {
  unit: UnitName;
  /** The snapped amount back in base units, for round-trip tests. */
  base: number;
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

export interface SnappedFraction {
  whole: number;
  numerator: number;
  denominator: number;
  /** The snapped value, for round-trip tests. */
  value: number;
}

/**
 * Rounds `raw` to the nearest multiple of 1/d for any listed denominator, and
 * splits the result into a whole part and a reduced fraction. A non-zero
 * quantity never rounds away to nothing — the finest granule is the floor.
 */
export function snapToFractions(raw: number, denominators: number[]): SnappedFraction {
  let best: { value: number; denominator: number } | undefined;
  for (const denominator of denominators) {
    const value = Math.round(raw * denominator) / denominator;
    const closer = !best || Math.abs(value - raw) < Math.abs(best.value - raw) - 1e-12;
    if (closer) best = { value, denominator };
  }
  const finest = Math.max(...denominators);
  let value = best!.value;
  let denominator = best!.denominator;
  if (value === 0 && raw > 0) {
    value = 1 / finest;
    denominator = finest;
  }
  const whole = Math.floor(value + 1e-9);
  const ticks = Math.round((value - whole) * denominator);
  const divisor = ticks === 0 ? 1 : greatestCommonDivisor(ticks, denominator);
  return {
    whole,
    numerator: ticks / divisor,
    denominator: ticks === 0 ? 1 : denominator / divisor,
    value,
  };
}

/** Rounds to the nearest fraction the rung's measuring set can pour. */
function snapToRung(amount: number, rung: Rung): SnappedQuantity {
  const snapped = snapToFractions(amount / UNITS[rung.unit].base, rung.denominators);
  return { ...snapped, unit: rung.unit, base: snapped.value * UNITS[rung.unit].base };
}

/** Picks the ladder rung for `amount` (grams or millilitres) and snaps it. */
export function snapCustomary(amount: number, dimension: Dimension): SnappedQuantity {
  const ladder = dimension === "volume" ? VOLUME_LADDER : MASS_LADDER;
  const rung = ladder.find((candidate) => amount >= candidate.min) ?? ladder[ladder.length - 1]!;
  return snapToRung(amount, rung);
}

function unitLabel(unit: UnitName, total: number): string {
  return unit === "cup" && total > 1 ? "cups" : unit;
}

/** A snapped value as a cook reads the number: "1½", "¾", "2". */
export function formatFraction(snapped: SnappedFraction): string {
  const fraction =
    snapped.numerator === 0
      ? ""
      : (GLYPHS[`${snapped.numerator}/${snapped.denominator}`] ??
        `${snapped.numerator}/${snapped.denominator}`);
  return snapped.whole === 0 && fraction !== "" ? fraction : `${snapped.whole}${fraction}`;
}

/** The snapped quantity as a cook reads it: "1½ cups", "¾ tsp", "2 lb". */
export function formatSnapped(snapped: SnappedQuantity): string {
  const total = snapped.whole + snapped.numerator / snapped.denominator;
  return `${formatFraction(snapped)} ${unitLabel(snapped.unit, total)}`;
}

/**
 * Countable things — boxes, cans, eggs, cloves. Halves, thirds and quarters
 * are the only splits worth naming, so a halved recipe reads "½ box" rather
 * than "0.5 box". The unit takes a plain s unless the author names the plural.
 */
const COUNT_DENOMINATORS = [4, 3];

/**
 * Regular English plurals: "es" after a sibilant, "ies" for a consonant + y,
 * "s" otherwise. Anything else — leaf, loaf — is what `unitPlural` is for.
 */
export function pluralize(unit: string): string {
  if (/(s|x|z|ch|sh)$/i.test(unit)) return `${unit}es`;
  if (/[^aeiou]y$/i.test(unit)) return `${unit.slice(0, -1)}ies`;
  return `${unit}s`;
}

export function formatCount(count: number, unit: string, unitPlural?: string): string {
  const snapped = snapToFractions(count, COUNT_DENOMINATORS);
  const total = snapped.whole + snapped.numerator / snapped.denominator;
  const label = total > 1 ? (unitPlural ?? pluralize(unit)) : unit;
  return `${formatFraction(snapped)} ${label}`;
}

/** Snaps and formats in one step. */
export function formatCustomary(amount: number, dimension: Dimension): string {
  return formatSnapped(snapCustomary(amount, dimension));
}

function trimmed(value: number, places: number): string {
  return String(Number(value.toFixed(places)));
}

/**
 * Metric rounding: whole units at 10 and above, one decimal below that, and
 * the larger unit past 1000.
 */
function formatMetric(amount: number, small: string, large: string): string {
  if (amount >= 1000) return `${trimmed(amount / 1000, 2)} ${large}`;
  if (amount >= 10) return `${Math.round(amount)} ${small}`;
  return `${trimmed(amount, 1)} ${small}`;
}

export function formatGrams(grams: number): string {
  return formatMetric(grams, "g", "kg");
}

export function formatMilliliters(milliliters: number): string {
  return formatMetric(milliliters, "ml", "l");
}
