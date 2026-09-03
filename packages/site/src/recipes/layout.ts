import { RecipeError } from "./units";

// The recipe table as a rightward merge diagram.
//
// Rows are ingredient uses, columns are moments. A step's cell covers every
// row its inputs reach — its own new rows plus the whole range of any output
// it consumes — and holds its columns until the step that takes it, so the
// last column is one cell over every row: reading down a column is everything
// in the bowl at that moment.
//
// WHEN a step happens is a window, not a point. Its earliest column is one
// past its latest input; its latest is one before whatever needs it. By
// default a step takes the early end — do it as soon as you can — and a step
// authored `start: "late"` takes the far end, for the things that must not sit
// around. Steps whose rows do not overlap then share a column.
//
// resolveRecipe() has already proved the uses-graph is a merge tree, so an
// in-order walk gives every subtree a contiguous run of rows by construction.
// Contiguity is not searched for and cannot fail.

export interface StepNode {
  id: string;
  /**
   * Children in authored order. A child with a `rowKey` is a leaf — an
   * ingredient use, or a later part of a divided output referring back to it;
   * one without is the step whose own subtree is drawn here.
   */
  uses: { id: string; rowKey?: string }[];
  /** Which end of its feasible window the step takes. Default "early". */
  start?: "early" | "late";
}

export interface StepPlacement {
  id: string;
  /** First row the cell covers. */
  row: number;
  rowspan: number;
  /** The moment the step happens in. Steps can share one. */
  column: number;
  /** Its own column through the one before the step that takes it. */
  colspan: number;
}

/**
 * A block of the grid no step covers: to the left of a row's first cell,
 * where the ingredient is not in play yet. Nothing is ever uncovered to the
 * right of a step, because a step's cell holds its columns until it is taken.
 */
export interface WaitBlock {
  row: number;
  rowspan: number;
  column: number;
  colspan: number;
}

export interface TableLayout {
  /** Row keys, top to bottom. */
  rows: string[];
  steps: StepPlacement[];
  waits: WaitBlock[];
  /** Per row, the step that first takes it. */
  firstStep: string[];
  /** Columns after packing. */
  columns: number;
}

/**
 * Which rows begin a stream: the first row each new step claims. The table
 * rules these boundaries heavier, so the ingredient column reads as blocks —
 * everything the cake takes, then everything the filling takes — rather than
 * one undifferentiated list.
 */
export function streamStarts(firstStep: string[]): boolean[] {
  return firstStep.map((step, row) => row > 0 && step !== firstStep[row - 1]);
}

/** Maximal runs of `false` in a row of the coverage grid. */
function gapsOf(covered: boolean[]): { column: number; colspan: number }[] {
  const gaps: { column: number; colspan: number }[] = [];
  let column = 0;
  while (column < covered.length) {
    if (covered[column]) {
      column += 1;
      continue;
    }
    let end = column;
    while (end < covered.length && !covered[end]) end += 1;
    gaps.push({ column, colspan: end - column });
    column = end;
  }
  return gaps;
}

/** Row order, column placement and spans. `steps` must be in authored order. */
export function layoutRecipe(steps: StepNode[]): TableLayout {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const inputsOf = (step: StepNode): string[] =>
    step.uses.filter((use) => byId.has(use.id)).map((use) => use.id);

  const rows: string[] = [];
  const range = new Map<string, { row: number; rowspan: number }>();
  const walk = (step: StepNode): void => {
    const row = rows.length;
    for (const use of step.uses) {
      if (use.rowKey === undefined) walk(byId.get(use.id)!);
      else rows.push(use.rowKey);
    }
    range.set(step.id, { row, rowspan: rows.length - row });
  };
  // A step nothing consumes is the root, and the last step is always it: any
  // other step is consumed by a step that comes after it.
  if (steps.length > 0) walk(steps[steps.length - 1]!);

  const consumers = new Map<string, string[]>(steps.map((step) => [step.id, []]));
  /** The one consumer that draws a step's whole subtree, and so covers its rows. */
  const parent = new Map<string, string>();
  for (const step of steps) {
    for (const use of step.uses) {
      if (!byId.has(use.id)) continue;
      consumers.get(use.id)!.push(step.id);
      if (use.rowKey === undefined) parent.set(use.id, step.id);
    }
  }

  // The window: how early the inputs allow, how late the things that need it
  // allow. Both are structural — read off the tree before any placement — so
  // one sweep can honour them without a second pass.
  const depth = new Map<string, number>();
  const depthOf = (id: string): number => {
    const cached = depth.get(id);
    if (cached !== undefined) return cached;
    const value = inputsOf(byId.get(id)!).reduce(
      (deepest, input) => Math.max(deepest, depthOf(input) + 1),
      0,
    );
    depth.set(id, value);
    return value;
  };
  const columns = steps.length === 0 ? 0 : Math.max(...steps.map((s) => depthOf(s.id))) + 1;

  const above = new Map<string, number>();
  const aboveOf = (id: string): number => {
    const cached = above.get(id);
    if (cached !== undefined) return cached;
    const value = consumers
      .get(id)!
      .reduce((longest, next) => Math.max(longest, aboveOf(next) + 1), 0);
    above.set(id, value);
    return value;
  };

  const column = new Map<string, number>();
  const occupants: string[][] = Array.from({ length: columns }, () => []);
  for (const step of steps) {
    const mine = range.get(step.id)!;
    const overlaps = (other: string): boolean => {
      const theirs = range.get(other)!;
      return mine.row < theirs.row + theirs.rowspan && theirs.row < mine.row + mine.rowspan;
    };
    const low = inputsOf(step).reduce(
      (after, input) => Math.max(after, column.get(input)! + 1),
      depthOf(step.id),
    );
    const high = columns - 1 - aboveOf(step.id);
    if (low > high) {
      throw new RecipeError(
        `step "${step.id}" has no column left: what it takes puts it at ${low + 1}, what takes it needs it by ${high + 1}.`,
      );
    }
    // Both guards below are unreachable for a merge tree — two steps whose
    // rows overlap are always ancestor and descendant, and a descendant is
    // always placed below its ancestor's floor. They are kept so a future
    // graph that is not a tree fails loudly instead of tiling wrong.
    const toward = step.start === "late" ? -1 : 1;
    let at = step.start === "late" ? high : low;
    while (at >= low && at <= high && occupants[at]!.some(overlaps)) at += toward;
    if (at < low || at > high) {
      const blocker = occupants[step.start === "late" ? low : high]!.find(overlaps);
      throw new RecipeError(
        `step "${step.id}" cannot share a column with "${blocker}", and its window has no room left.`,
      );
    }
    occupants[at]!.push(step.id);
    column.set(step.id, at);
  }

  const placements: StepPlacement[] = steps.map((step) => {
    const own = column.get(step.id)!;
    const taken = parent.get(step.id);
    return {
      id: step.id,
      ...range.get(step.id)!,
      column: own,
      colspan: (taken === undefined ? columns : column.get(taken)!) - own,
    };
  });

  const covered = rows.map(() => new Array<boolean>(columns).fill(false));
  const firstStep = rows.map(() => "");
  const firstColumn = rows.map(() => columns);
  for (const placement of placements) {
    for (let row = placement.row; row < placement.row + placement.rowspan; row += 1) {
      for (let at = placement.column; at < placement.column + placement.colspan; at += 1) {
        covered[row]![at] = true;
      }
      if (placement.column < firstColumn[row]!) {
        firstColumn[row] = placement.column;
        firstStep[row] = placement.id;
      }
    }
  }

  // Rows whose uncovered columns line up merge into one block, so a stream
  // waiting through the same moments reads as one hatched region.
  const waits: WaitBlock[] = [];
  const shape = (row: number) => JSON.stringify(gapsOf(covered[row]!));
  for (let row = 0; row < rows.length; ) {
    const key = shape(row);
    let end = row + 1;
    while (end < rows.length && shape(end) === key) end += 1;
    for (const gap of gapsOf(covered[row]!)) {
      waits.push({ row, rowspan: end - row, ...gap });
    }
    row = end;
  }

  return { rows, steps: placements, waits, firstStep, columns };
}
