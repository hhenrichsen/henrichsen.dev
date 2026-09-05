import type { ResolvedStep } from "./model";

// The Method reading of a recipe: the table's columns spelled out, in the
// same order and under the same numbers.
//
// Packing puts several steps in one column. One of them is the column's own
// step — the line the recipe follows — and it carries the column's number;
// the others ran alongside it and are listed straight after it, unnumbered,
// because the number names a column and the column is already spoken for.

export interface MethodEntry {
  step: ResolvedStep;
  /**
   * The column's number, 1-based — the same number the table's header shows.
   * A step packed beside one has none: it is known by its output name.
   */
  ordinal?: number;
}

/** The prior outputs a step draws whole, in authored order. */
function consumedOutputs(step: ResolvedStep): string[] {
  return step.uses
    .filter((use) => use.kind === "step" && use.rowKey === undefined)
    .map((use) => use.id);
}

/**
 * The step that owns each column: of the steps placed there, the one lying on
 * the longest path through the recipe — the main line, rather than something
 * run beside it. Measured both ways, because a side stream can be as deep as
 * the main line behind it and still be a side stream ahead of it. Ties go to
 * authored order.
 */
export function columnOwners(
  steps: ResolvedStep[],
  columnOf: Map<string, number>,
  columns: number,
): Map<number, ResolvedStep> {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const takers = new Map<string, string[]>(steps.map((step) => [step.id, []]));
  for (const step of steps) {
    for (const input of consumedOutputs(step)) takers.get(input)!.push(step.id);
  }

  const behind = new Map<string, number>();
  const behindOf = (id: string): number => {
    const cached = behind.get(id);
    if (cached !== undefined) return cached;
    const value =
      1 + consumedOutputs(byId.get(id)!).reduce((deep, input) => Math.max(deep, behindOf(input)), 0);
    behind.set(id, value);
    return value;
  };

  const ahead = new Map<string, number>();
  const aheadOf = (id: string): number => {
    const cached = ahead.get(id);
    if (cached !== undefined) return cached;
    const value = takers.get(id)!.reduce((far, taker) => Math.max(far, aheadOf(taker) + 1), 0);
    ahead.set(id, value);
    return value;
  };

  const through = (id: string) => behindOf(id) + aheadOf(id);

  const owners = new Map<number, ResolvedStep>();
  for (let column = 0; column < columns; column += 1) {
    const here = steps.filter((step) => columnOf.get(step.id) === column);
    owners.set(
      column,
      here.reduce((best, step) => (through(step.id) > through(best.id) ? step : best)),
    );
  }
  return owners;
}

/**
 * The method as one flat list: each column's own step under its number, then
 * whatever else was placed in that column, in authored order.
 */
export function buildMethod(
  steps: ResolvedStep[],
  columnOf: Map<string, number>,
  columns: number,
): { entries: MethodEntry[]; owners: Map<number, ResolvedStep> } {
  const owners = columnOwners(steps, columnOf, columns);
  const entries: MethodEntry[] = [];
  for (let column = 0; column < columns; column += 1) {
    const owner = owners.get(column)!;
    entries.push({ step: owner, ordinal: column + 1 });
    for (const step of steps) {
      if (columnOf.get(step.id) === column && step.id !== owner.id) entries.push({ step });
    }
  }
  return { entries, owners };
}
