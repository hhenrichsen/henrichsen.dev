import { densityFor } from "./densities";
import {
  type Dimension,
  RecipeError,
  UNITS,
  formatCount,
  formatCustomary,
  formatGrams,
  parseCustomary,
  toBase,
} from "./units";

// The authored recipe, and the recipe every renderer reads.
//
// A recipe is a MERGE TREE: each ingredient use is a leaf, each step is an
// internal node over the things it combines, and one step — the last — is the
// root. A divided ingredient or a divided step output takes one leaf per part,
// so a thing used twice is still two leaves and never two parents.
//
// Resolution validates that shape and completes every quantity in both unit
// systems, or it throws with the field the author has to fix. Nothing is
// guessed, so a page renders the same numbers on every machine.

export interface RawIngredient {
  id: string;
  name: string;
  grams?: number;
  customary?: string;
  /** How many of `unit`; a box, a can, an egg. `grams` may ride alongside. */
  count?: number;
  unit?: string;
  unitPlural?: string;
  /** Unconvertible authored text: "to taste", "a splash". */
  amount?: string;
  /** g/ml — the only bridge between mass and volume. */
  density?: number;
  prep?: string;
  divided?: boolean;
}

export interface RawPartialRef {
  id: string;
  grams?: number;
  customary?: string;
  count?: number;
}

export type RawRef = string | RawPartialRef;

export interface RawStep {
  /** Slug naming the step's OUTPUT, e.g. "dough". */
  id: string;
  do: string;
  uses: RawRef[];
  /**
   * Where in its feasible window the step sits. "early" (the default) does it
   * as soon as its inputs allow; "late" holds it until just before whatever
   * needs it — for the things that must not sit around.
   */
  start?: "early" | "late";
  /** The output is split across later steps, each naming its part. */
  divided?: boolean;
  time?: string;
  temp?: string;
  image?: string;
  title?: string;
}

export interface RawRecipe {
  yield?: string;
  serves?: number;
  image?: string;
  ingredients: RawIngredient[];
  steps: RawStep[];
}

export interface MeasuredQuantity {
  kind: Dimension;
  grams: number;
  milliliters?: number;
  customary: string;
  metric: string;
}

/**
 * Something a cook counts rather than measures: a box, a can, an egg. It
 * scales, but no unit toggle turns a box into anything else — the toggle only
 * reaches the supplementary weight, when the author gave one.
 */
export interface CountQuantity {
  kind: "count";
  count: number;
  unit: string;
  unitPlural?: string;
  /** Supplementary reading, e.g. what is in the can. */
  grams?: number;
  /** "1 box", or "1 box (396 g)". */
  customary: string;
  /** The weight when there is one, else the count again. */
  metric: string;
}

/** An amount the author wrote out and no arithmetic touches. */
export interface FreeQuantity {
  kind: "free";
  text: string;
}

export type Quantity = MeasuredQuantity | CountQuantity | FreeQuantity;

/** Everything scaling multiplies: measured amounts and counts alike. */
export type ScalableQuantity = MeasuredQuantity | CountQuantity;

export function isMeasured(quantity: Quantity): quantity is MeasuredQuantity {
  return quantity.kind === "mass" || quantity.kind === "volume";
}

export function isCount(quantity: Quantity): quantity is CountQuantity {
  return quantity.kind === "count";
}

export function isScalable(quantity: Quantity): quantity is ScalableQuantity {
  return quantity.kind !== "free";
}

export interface ResolvedIngredient {
  id: string;
  name: string;
  prep?: string;
  divided: boolean;
  /** Authored g/ml; also says the ingredient reads by volume. */
  density?: number;
  /** The shared table's g/ml for this name; rescues a volume with no grams. */
  fallbackDensity?: number;
  /** The whole amount the shopping list asks for. */
  quantity: Quantity;
}

/**
 * One table row: a single use of an ingredient, or a later step's draw on a
 * divided output. A thing used more than once earns a row per part, each
 * sitting where that part is used; `total` carries the whole amount so the
 * left column still reads as a shopping list.
 */
export interface RecipeRow {
  /** `<id>` for a whole use, `<id>#<n>` for one part. */
  key: string;
  source: "ingredient" | "output";
  sourceId: string;
  name: string;
  prep?: string;
  quantity: Quantity;
  /** The whole a part was taken from; only a scalable thing has one. */
  total?: ScalableQuantity;
}

export interface ResolvedIngredientUse {
  kind: "ingredient";
  id: string;
  /** The row this use owns. */
  rowKey: string;
  name: string;
  quantity: Quantity;
}

export interface ResolvedStepUse {
  kind: "step";
  id: string;
  title: string;
  /** Set when this use takes a named part of a divided output. */
  quantity?: Quantity;
  /**
   * Set on every part after the first: this use is a referencing ROW rather
   * than the point where the output's own subtree is drawn.
   */
  rowKey?: string;
}

export type ResolvedUse = ResolvedIngredientUse | ResolvedStepUse;

export interface ResolvedStep {
  id: string;
  title: string;
  do: string;
  start?: "early" | "late";
  divided: boolean;
  time?: string;
  temp?: string;
  image?: string;
  uses: ResolvedUse[];
}

export interface ResolvedRecipe {
  yield?: string;
  serves?: number;
  image?: string;
  ingredients: ResolvedIngredient[];
  /** Every row, keyed; the table's order comes from the layout walk. */
  rows: RecipeRow[];
  steps: ResolvedStep[];
  /** Non-fatal author notices, logged by the route that renders the page. */
  warnings: string[];
}

/**
 * Parts may fall this far short of the total before it reads as a typo. Half
 * a gram is nothing on a scale; half an egg is not, so counting sets its own
 * floor.
 */
function tolerance(total: number, floor: number): number {
  return Math.max(floor, total * 0.005);
}

function titleFromId(id: string): string {
  return id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
}

interface QuantitySource {
  grams?: number;
  customary?: string;
  count?: number;
  unit?: string;
  unitPlural?: string;
  amount?: string;
  density?: number;
  fallbackDensity?: number;
}

/** A plain mass, already in grams. */
function massQuantity(grams: number): MeasuredQuantity {
  return {
    kind: "mass",
    grams,
    customary: formatCustomary(grams, "mass"),
    metric: formatGrams(grams),
  };
}

/** A count, with the weight in parentheses when the author gave one. */
export function countQuantity(
  count: number,
  unit: string,
  unitPlural: string | undefined,
  grams: number | undefined,
): CountQuantity {
  const counted = formatCount(count, unit, unitPlural);
  return {
    kind: "count",
    count,
    unit,
    unitPlural,
    grams,
    customary: grams === undefined ? counted : `${counted} (${formatGrams(grams)})`,
    metric: grams === undefined ? counted : formatGrams(grams),
  };
}

function resolveCount(source: QuantitySource, where: string): CountQuantity {
  if (source.customary !== undefined || source.amount !== undefined) {
    throw new RecipeError(
      `${where}: a \`count:\` is not a measurement, so it cannot also carry \`customary:\` or \`amount:\`.`,
    );
  }
  if (!source.unit) {
    throw new RecipeError(`${where}: a \`count:\` needs the \`unit:\` it counts — "box", "egg".`);
  }
  if (!(source.count! > 0)) {
    throw new RecipeError(`${where}: \`count:\` must be a positive number.`);
  }
  return countQuantity(source.count!, source.unit, source.unitPlural, source.grams);
}

/**
 * Fills in whichever system the author left out. Same-dimension unit maths
 * needs nothing; crossing between mass and volume needs a density, and without
 * one the build stops rather than inventing it.
 *
 * An authored `density:` says "this ingredient is measured by volume", so it
 * decides which way the customary reading goes as well. `fallbackDensity` —
 * the shared table's value for the name — only rescues a volume that has no
 * grams; it never turns something the author weighed into a cup reading.
 */
export function resolvePart(
  source: { grams?: number; customary?: string; density?: number; fallbackDensity?: number },
  where: string,
): MeasuredQuantity {
  const { density } = source;
  if (density !== undefined && !(density > 0)) {
    throw new RecipeError(`${where}: density must be a positive number of g/ml.`);
  }
  const bridge = density ?? source.fallbackDensity;

  let grams = source.grams;
  let milliliters: number | undefined;
  let kind: Dimension;

  if (source.customary !== undefined) {
    const parsed = parseCustomary(source.customary, where);
    const amount = toBase(parsed);
    if (UNITS[parsed.unit].dimension === "volume") {
      kind = "volume";
      milliliters = amount;
      if (grams === undefined) {
        if (bridge === undefined) {
          throw new RecipeError(
            `${where}: "${source.customary}" is a volume, so grams cannot be derived. Add \`grams:\`, a \`density:\` in g/ml, or an entry for it in src/recipes/densities.ts.`,
          );
        }
        grams = amount * bridge;
      }
    } else {
      kind = "mass";
      grams ??= amount;
      if (density !== undefined) milliliters = grams / density;
    }
  } else {
    if (grams === undefined) {
      throw new RecipeError(`${where}: needs \`grams:\`, \`customary:\` or \`amount:\`.`);
    }
    if (density !== undefined) {
      kind = "volume";
      milliliters = grams / density;
    } else {
      kind = "mass";
    }
  }

  return {
    kind,
    grams,
    milliliters,
    customary: formatCustomary(kind === "volume" ? milliliters! : grams, kind),
    metric: formatGrams(grams),
  };
}

/** A count, a measured part, or the `amount:` form a cook does not measure. */
export function resolveQuantity(source: QuantitySource, where: string): Quantity {
  if (source.count !== undefined) return resolveCount(source, where);
  if (source.amount === undefined) return resolvePart(source, where);
  if (source.grams !== undefined || source.customary !== undefined) {
    throw new RecipeError(
      `${where}: \`amount:\` is the form for what cannot be measured, so it cannot also carry \`grams:\` or \`customary:\`.`,
    );
  }
  return { kind: "free", text: source.amount };
}

function refId(ref: RawRef): string {
  return typeof ref === "string" ? ref : ref.id;
}

function isPartial(ref: RawRef): ref is RawPartialRef {
  return (
    typeof ref !== "string" &&
    (ref.grams !== undefined || ref.customary !== undefined || ref.count !== undefined)
  );
}

/**
 * Validates and completes an authored recipe. Throws RecipeError on anything
 * the author must fix — including every way the recipe stops being a tree —
 * and returns warnings for what only reads as suspicious.
 */
export function resolveRecipe(raw: RawRecipe, slug: string): ResolvedRecipe {
  const at = (rest: string) => `recipe "${slug}" ${rest}`;
  const warnings: string[] = [];

  const seen = new Set<string>();
  for (const id of [...raw.ingredients.map((i) => i.id), ...raw.steps.map((s) => s.id)]) {
    if (seen.has(id)) {
      throw new RecipeError(at(`uses the id "${id}" twice; ingredient and step ids share one namespace.`));
    }
    seen.add(id);
  }

  const ingredients: ResolvedIngredient[] = raw.ingredients.map((ingredient) => {
    const where = at(`ingredient "${ingredient.name}"`);
    if (ingredient.amount !== undefined && ingredient.divided) {
      throw new RecipeError(
        `${where}: an \`amount:\` has no total to divide, so it cannot be \`divided: true\`.`,
      );
    }
    return {
      id: ingredient.id,
      name: ingredient.name,
      prep: ingredient.prep,
      divided: ingredient.divided === true,
      density: ingredient.density,
      fallbackDensity: densityFor(ingredient.name),
      quantity: resolveQuantity(
        { ...ingredient, fallbackDensity: densityFor(ingredient.name) },
        where,
      ),
    };
  });
  const byIngredient = new Map(ingredients.map((i) => [i.id, i]));
  const dividedSteps = new Set(raw.steps.filter((step) => step.divided).map((step) => step.id));

  const rows: RecipeRow[] = [];
  const steps: ResolvedStep[] = [];
  const byStep = new Map<string, ResolvedStep>();
  const consumers = new Map<string, string[]>();
  const uses = new Map<string, number>();
  /** Leaf grams under each step, for the mass a divided output can hand on. */
  const outputGrams = new Map<string, number | undefined>();
  /** Parts taken so far, in whatever space that thing is divided in. */
  const parts = new Map<string, number>();

  for (const step of raw.steps) {
    if (step.uses.length === 0) {
      throw new RecipeError(at(`step "${step.id}" uses nothing; every step combines something.`));
    }
    const resolvedUses: ResolvedUse[] = [];
    let mass: number | undefined = 0;
    for (const ref of step.uses) {
      const id = refId(ref);
      const ingredient = byIngredient.get(id);
      const earlier = byStep.get(id);
      if (ingredient) {
        const partial = isPartial(ref);
        if (ingredient.divided && !partial) {
          throw new RecipeError(
            at(`step "${step.id}" uses divided ingredient "${id}" without a quantity; name the part it takes.`),
          );
        }
        if (!ingredient.divided && partial) {
          throw new RecipeError(
            at(`step "${step.id}" takes part of "${id}", which is not marked \`divided: true\`.`),
          );
        }
        const count = uses.get(id) ?? 0;
        if (!ingredient.divided && count > 0) {
          throw new RecipeError(
            at(`ingredient "${id}" is used by more than one step; mark it \`divided: true\` and name each part.`),
          );
        }
        uses.set(id, count + 1);
        const whole = ingredient.quantity;
        let quantity: Quantity = whole;
        if (partial) {
          const where = at(`step "${step.id}" use of "${id}"`);
          // A part is taken in the space the whole is measured in: counts off
          // a counted thing, grams off a weighed one.
          if (isCount(whole)) {
            if (ref.count === undefined) {
              throw new RecipeError(
                `${where}: "${id}" is counted in ${whole.unit}s, so name the part as \`count:\`.`,
              );
            }
            quantity = countQuantity(ref.count, whole.unit, whole.unitPlural, ref.grams);
            parts.set(id, (parts.get(id) ?? 0) + ref.count);
          } else {
            const part = resolvePart(
              {
                grams: ref.grams,
                customary: ref.customary,
                density: ingredient.density,
                fallbackDensity: ingredient.fallbackDensity,
              },
              where,
            );
            quantity = part;
            parts.set(id, (parts.get(id) ?? 0) + part.grams);
          }
        }
        const weight = isScalable(quantity) ? quantity.grams : undefined;
        mass = weight !== undefined && mass !== undefined ? mass + weight : undefined;
        const rowKey = ingredient.divided ? `${id}#${count}` : id;
        rows.push({
          key: rowKey,
          source: "ingredient",
          sourceId: id,
          name: ingredient.name,
          prep: ingredient.prep,
          quantity,
          total: ingredient.divided && isScalable(whole) ? whole : undefined,
        });
        resolvedUses.push({ kind: "ingredient", id, rowKey, name: ingredient.name, quantity });
      } else if (earlier) {
        const partial = isPartial(ref);
        if (earlier.divided && !partial) {
          throw new RecipeError(
            at(`step "${step.id}" uses divided output "${id}" without a quantity; name the part it takes.`),
          );
        }
        if (!earlier.divided && partial) {
          throw new RecipeError(
            at(`step "${step.id}" takes part of step output "${id}", which is not marked \`divided: true\`.`),
          );
        }
        const taken = consumers.get(id) ?? [];
        if (!earlier.divided && taken.length > 0) {
          throw new RecipeError(
            at(`step output "${id}" is used by both "${taken[0]}" and "${step.id}"; a recipe is a merge tree, so mark it \`divided: true\` and name each part.`),
          );
        }
        consumers.set(id, [...taken, step.id]);
        const outputTotal = outputGrams.get(id);
        const use: ResolvedStepUse = { kind: "step", id, title: earlier.title };
        if (partial) {
          const quantity = resolvePart(
            { grams: ref.grams, customary: ref.customary },
            at(`step "${step.id}" use of "${id}"`),
          );
          parts.set(id, (parts.get(id) ?? 0) + quantity.grams);
          use.quantity = quantity;
          mass = mass === undefined ? undefined : mass + quantity.grams;
          // The output's own subtree is drawn once, where it is first taken;
          // every later part is a row that refers back to it.
          if (taken.length > 0) {
            const rowKey = `${id}#${taken.length}`;
            use.rowKey = rowKey;
            rows.push({
              key: rowKey,
              source: "output",
              sourceId: id,
              name: earlier.title,
              quantity,
              total: outputTotal === undefined ? undefined : massQuantity(outputTotal),
            });
          }
        } else {
          mass = outputTotal === undefined || mass === undefined ? undefined : mass + outputTotal;
        }
        resolvedUses.push(use);
      } else {
        throw new RecipeError(
          at(`step "${step.id}" uses "${id}", which is neither an ingredient nor an earlier step.`),
        );
      }
    }
    const resolved: ResolvedStep = {
      id: step.id,
      title: step.title ?? titleFromId(step.id),
      do: step.do,
      start: step.start,
      divided: dividedSteps.has(step.id),
      time: step.time,
      temp: step.temp,
      image: step.image,
      uses: resolvedUses,
    };
    steps.push(resolved);
    byStep.set(step.id, resolved);
    outputGrams.set(step.id, mass);
  }

  const roots = steps.filter((step) => (consumers.get(step.id) ?? []).length === 0);
  if (roots.length > 1) {
    throw new RecipeError(
      at(`ends in ${roots.length} steps (${roots.map((step) => `"${step.id}"`).join(", ")}); a recipe finishes in one.`),
    );
  }

  /**
   * Fails when the parts overrun the whole, warns when they fall short. The
   * sum is compared in whatever space the thing is divided in — grams for a
   * weighed ingredient, whole units for a counted one — and `show` prints it
   * back in that space.
   */
  const checkParts = (
    label: string,
    total: number,
    sum: number,
    show: (value: number) => string,
    floor = 0.5,
  ): void => {
    const slack = tolerance(total, floor);
    if (sum > total + slack) {
      throw new RecipeError(
        at(`divided ${label} is used ${show(sum)} across its steps but only ${show(total)} is listed.`),
      );
    }
    if (sum < total - slack) {
      warnings.push(`divided ${label} lists ${show(total)} but its steps use ${show(sum)}.`);
    }
  };

  for (const ingredient of ingredients) {
    if ((uses.get(ingredient.id) ?? 0) === 0) {
      throw new RecipeError(
        at(`ingredient "${ingredient.id}" is never used by a step; every row belongs to a cell.`),
      );
    }
    const total = ingredient.quantity;
    if (!ingredient.divided) continue;
    const label = `ingredient "${ingredient.id}"`;
    const sum = parts.get(ingredient.id) ?? 0;
    if (isCount(total)) {
      checkParts(
        label,
        total.count,
        sum,
        (value) => formatCount(value, total.unit, total.unitPlural),
        1e-6,
      );
    } else if (isMeasured(total)) {
      checkParts(label, total.grams, sum, formatGrams);
    }
  }

  for (const step of steps) {
    if (!step.divided) continue;
    // A step carrying an unmeasurable `amount:` has no mass to balance
    // against, so its parts are taken on trust.
    const total = outputGrams.get(step.id);
    if (total !== undefined) {
      checkParts(`output "${step.id}"`, total, parts.get(step.id) ?? 0, formatGrams);
    }
  }

  return {
    yield: raw.yield,
    serves: raw.serves,
    image: raw.image,
    ingredients,
    rows,
    steps,
    warnings,
  };
}
