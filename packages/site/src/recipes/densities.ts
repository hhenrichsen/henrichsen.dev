/**
 * Kitchen densities, grams per millilitre.
 *
 * These are how an ingredient sits in a measuring cup — scooped and levelled,
 * or packed where a cook packs it — not the physical density of the pure
 * substance. That is the number a cups-to-grams conversion needs, and it is
 * why butter reads 0.96 here rather than the 0.91 of melted fat. Values are
 * the common US references divided by one US cup (236.5882365 ml), rounded to
 * three places.
 *
 * A recipe's own `density:` always wins; this table is only consulted when an
 * ingredient authors none. Lookup is an EXACT match on the normalised name
 * (lowercased, punctuation dropped, whitespace collapsed) — no stemming and
 * no partial matching, because "almond flour" is not "flour" and a wrong
 * density is worse than a build failure.
 *
 * To extend: add the full name a cook would write, plus every spelling you
 * want to answer to, each with its own entry. Salt is the caution — brands
 * differ by nearly a factor of two by volume, so the kosher entries name the
 * brand they came from and anything else should carry its own `density:`.
 */
const DENSITIES: Record<string, number> = {
  // Liquids
  water: 1,
  milk: 1.03,
  "whole milk": 1.03,
  "heavy cream": 0.994,
  "olive oil": 0.915,
  "extra virgin olive oil": 0.915,
  "vegetable oil": 0.92,
  "canola oil": 0.92,
  "sunflower oil": 0.92,
  "neutral oil": 0.92,
  honey: 1.42,
  "maple syrup": 1.32,
  "almond extract": 0.88,
  "vanilla extract": 0.88,

  // Flours — 125 g, 127 g and 120 g per cup
  flour: 0.528,
  "all purpose flour": 0.528,
  "allpurpose flour": 0.528,
  "plain flour": 0.528,
  "bread flour": 0.537,
  "whole wheat flour": 0.507,

  // Sugars — 200 g, 213 g packed, 120 g per cup
  sugar: 0.845,
  "granulated sugar": 0.845,
  "caster sugar": 0.845,
  "brown sugar": 0.9,
  "light brown sugar": 0.9,
  "dark brown sugar": 0.9,
  "powdered sugar": 0.507,
  "confectioners sugar": 0.507,
  "icing sugar": 0.507,

  // Fats — 227 g per cup, as a stick packs
  butter: 0.959,
  "unsalted butter": 0.959,
  "salted butter": 0.959,

  // Salt. Diamond Crystal kosher is 2.8 g/tsp; Morton kosher is 4.8 g/tsp.
  salt: 1.2,
  "table salt": 1.2,
  "fine salt": 1.2,
  "fine sea salt": 1.2,
  "sea salt": 1.2,
  "kosher salt": 0.568,
  "diamond crystal kosher salt": 0.568,
  "morton kosher salt": 0.974,
  "coarse sea salt": 0.8,
};

/** The form a name is looked up under. */
export function densityKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The shared density for `name`, or undefined when the table has none. */
export function densityFor(name: string): number | undefined {
  return DENSITIES[densityKey(name)];
}

/** Every name the table answers to, for tests and tooling. */
export const DENSITY_NAMES: readonly string[] = Object.keys(DENSITIES);
