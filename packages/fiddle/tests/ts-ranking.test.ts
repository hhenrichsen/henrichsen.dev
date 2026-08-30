// Completion ranking against the real language service (same setup as the
// ts-parity suite): the contextual-type partition, the general boost tiers
// that replaced the raw sortText→boost mapping, and the bound on how many
// entries per request get their type resolved.
import { describe, it, expect, beforeAll } from "vitest";
import ts from "typescript";
import {
  CONTEXTUAL_RESOLUTION_LIMIT,
  RANK_TIER,
  generalBoost,
  rankCompletionEntries,
  type ContextualScope,
} from "../src/ts-ranking";
import type { TsCompletionEntry } from "../src/ts-protocol";
import { isAllowlistedSpecifier } from "../src/ts-protocol";
import { buildTestEnv, type TestTsEnv } from "./helpers/ts-env";

let testEnv: TestTsEnv;
let fileCounter = 0;

const PRELUDE = `import { Circle, Layout, initial, signal, makeScene2D } from "@canvas-commons/2d";
import type { CircleProps } from "@canvas-commons/2d";
import { createRef } from "@canvas-commons/core";
import type { SignalValue, SimpleSignal } from "@canvas-commons/core";

function scaled(factor: number) { return (_target: unknown, _key: string) => {}; }
function stage(node: Layout) { return node; }
`;

interface Ranked {
  entries: TsCompletionEntry[];
  assignabilityChecks: number;
}

// Everything handleCompletions() in the worker does, minus the postMessage:
// raw completions, the auto-import allowlist filter, then ranking against a
// checker whose isTypeAssignableTo is counted so a test can assert the bound.
function rankAt(source: string, pos: number = source.length): Ranked {
  fileCounter += 1;
  const fileName = `/fiddles/ranking-${fileCounter}/index.tsx`;
  testEnv.env.createFile(fileName, source);

  const info = testEnv.env.languageService.getCompletionsAtPosition(fileName, pos, {
    includeCompletionsForModuleExports: true,
    includeCompletionsForImportStatements: true,
    includeCompletionsWithInsertText: true,
  });
  const filtered = (info?.entries ?? [])
    .filter((entry) => !entry.source || isAllowlistedSpecifier(entry.source.replace(/^["']|["']$/g, "")))
    .map((entry) => ({
      name: entry.name,
      kind: entry.kind,
      kindModifiers: entry.kindModifiers,
      sortText: entry.sortText,
      source: entry.source,
    }));

  const program = testEnv.env.languageService.getProgram();
  if (!program) throw new Error("no program");
  const checker = program.getTypeChecker();
  let assignabilityChecks = 0;
  const counting: ts.TypeChecker = {
    ...checker,
    isTypeAssignableTo: (a: ts.Type, b: ts.Type) => {
      assignabilityChecks += 1;
      return checker.isTypeAssignableTo(a, b);
    },
  };
  const scope: ContextualScope = {
    program,
    checker: counting,
    moduleResolutionHost: testEnv.env.sys,
    sourceFile: program.getSourceFile(fileName) as ts.SourceFile,
    pos,
  };
  return { entries: rankCompletionEntries(filtered, scope), assignabilityChecks };
}

function contextualNames(ranked: Ranked): string[] {
  return ranked.entries.filter((entry) => entry.section?.rank === 1).map((entry) => entry.name);
}

function sectionNameOf(ranked: Ranked): string | undefined {
  return ranked.entries.find((entry) => entry.section?.rank === 1)?.section?.name;
}

function byBoost(entries: TsCompletionEntry[], prefix: string): TsCompletionEntry[] {
  const lower = prefix.toLowerCase();
  return entries
    .filter((entry) => entry.name.toLowerCase().startsWith(lower))
    .sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
}

describe("ts ranking — contextual type partition", () => {
  beforeAll(() => {
    testEnv = buildTestEnv();
  }, 60_000);

  it("a decorator argument typed `number` leads with the numeric symbol and leaves the string one behind", () => {
    const source = `${PRELUDE}const spin = 3;
const spinner = "x";
class Blip {
  @scaled(sp)
  public declare readonly amount: SimpleSignal<number, this>;
}
`;
    const ranked = rankAt(source, source.indexOf("@scaled(sp)") + "@scaled(sp".length);
    expect(sectionNameOf(ranked)).toBe("number");
    expect(contextualNames(ranked)).toContain("spin");
    expect(contextualNames(ranked)).not.toContain("spinner");
  });

  it("no keyword reaches the contextual group of a numeric decorator argument", () => {
    const source = `${PRELUDE}const spin = 3;
class Blip {
  @scaled(s)
  public declare readonly amount: SimpleSignal<number, this>;
}
`;
    const ranked = rankAt(source, source.indexOf("@scaled(s)") + "@scaled(s".length);
    const keywords = ranked.entries.filter((entry) => entry.kind === "keyword");
    expect(keywords.length).toBeGreaterThan(0);
    expect(keywords.every((entry) => entry.section?.rank !== 1)).toBe(true);
  });

  it("a Layout-typed parameter puts Layout, Rect and View2D in the contextual group", () => {
    const source = `${PRELUDE}
export default makeScene2D(function* (view) {
  stage();
});
`;
    const ranked = rankAt(source, source.lastIndexOf("stage(") + "stage(".length);
    const names = contextualNames(ranked);
    expect(sectionNameOf(ranked)).toBe("Layout");
    for (const subclass of ["Layout", "Rect", "View2D", "Circle"]) {
      expect(names, `${subclass} should rank into the Layout group`).toContain(subclass);
    }
    // createRef is an allowlisted export that is not a Layout — it belongs in
    // the tail, which is what makes the group a real signal rather than
    // "everything the allowlist offers".
    expect(names).not.toContain("createRef");
  });

  it("an unimported subclass outranks every same-prefix lib global under a Layout parameter", () => {
    const source = `${PRELUDE}
export default makeScene2D(function* (view) {
  stage(Re
});
`;
    const ranked = rankAt(source, source.indexOf("stage(Re") + "stage(Re".length);
    expect(contextualNames(ranked)).toEqual(["Rect"]);
    const rect = ranked.entries.find((entry) => entry.name === "Rect");
    const libGlobal = ranked.entries.find((entry) => entry.name === "ReadableStream");
    expect(rect?.section?.rank).toBe(1);
    expect(libGlobal?.section?.rank).toBe(2);
  });

  // A `() => number` is a function, not a number: the rule is the entry's own
  // type being assignable, never its return type.
  it("a function returning the contextual type is not a contextual match", () => {
    const source = `${PRELUDE}const spun = 3;
function spunFactory(): number { return 1; }
class Blip {
  @scaled(spun)
  public declare readonly amount: SimpleSignal<number, this>;
}
`;
    const ranked = rankAt(source, source.indexOf("@scaled(spun)") + "@scaled(spun".length);
    expect(contextualNames(ranked)).toContain("spun");
    expect(contextualNames(ranked)).not.toContain("spunFactory");
  });

  it("partitions rather than filters — every entry survives, the non-matching ones into the tail", () => {
    const source = `${PRELUDE}
export default makeScene2D(function* (view) {
  stage(Re
});
`;
    const pos = source.indexOf("stage(Re") + "stage(Re".length;
    const ranked = rankAt(source, pos);
    expect(ranked.entries.length).toBeGreaterThan(100);
    expect(ranked.entries.every((entry) => entry.section !== undefined)).toBe(true);
    expect(ranked.entries.filter((entry) => entry.section?.rank === 2).length).toBeGreaterThan(0);
  });

  it("leaves the list unsectioned where there is no contextual type", () => {
    const source = `${PRELUDE}const z = cir`;
    const ranked = rankAt(source);
    expect(ranked.entries.some((entry) => entry.name === "Circle")).toBe(true);
    expect(ranked.entries.every((entry) => entry.section === undefined)).toBe(true);
  });

  it("resolves no more entry types per request than the bound allows", () => {
    const source = `${PRELUDE}
export default makeScene2D(function* (view) {
  stage();
});
`;
    const ranked = rankAt(source, source.lastIndexOf("stage(") + "stage(".length);
    expect(ranked.entries.length).toBeGreaterThan(CONTEXTUAL_RESOLUTION_LIMIT);
    expect(ranked.assignabilityChecks).toBeGreaterThan(0);
    expect(ranked.assignabilityChecks).toBeLessThanOrEqual(CONTEXTUAL_RESOLUTION_LIMIT);
  });

  it("skips the pass entirely when the position has no contextual type", () => {
    const source = `${PRELUDE}const z = cir`;
    expect(rankAt(source).assignabilityChecks).toBe(0);
  });
});

describe("ts ranking — general boost (the sortText→boost fix)", () => {
  beforeAll(() => {
    testEnv = buildTestEnv();
  }, 60_000);

  // The deferred rough edge this closes: TS gives keywords sortText 15 and
  // auto-import suggestions 16, so mapping sortText straight to a boost put
  // every keyword ahead of every unimported symbol.
  it("an unimported vendor export outranks a same-prefix keyword", () => {
    const ranked = rankAt(`const z = co`);
    const ordered = byBoost(ranked.entries, "co");
    const keyword = ordered.find((entry) => entry.kind === "keyword");
    const vendorExport = ordered.find((entry) => entry.source);
    expect(keyword, "expected a `co…` keyword in the entry set").toBeTruthy();
    expect(vendorExport, "expected an unimported `co…` vendor export").toBeTruthy();
    expect(vendorExport!.boost).toBeGreaterThan(keyword!.boost as number);
    expect(ordered.indexOf(vendorExport!)).toBeLessThan(ordered.indexOf(keyword!));
  });

  it("ranks in-scope symbols above unimported exports, both above lib globals, keywords last", () => {
    const source = `${PRELUDE}const localColor = 1;
const z = co`;
    const ranked = rankAt(source);
    const boostOf = (name: string) => ranked.entries.find((entry) => entry.name === name)?.boost;
    expect(boostOf("localColor")).toBe(RANK_TIER.inScope);
    expect(boostOf("colorSignal")).toBe(RANK_TIER.autoImport);
    expect(boostOf("confirm")).toBe(RANK_TIER.ambientGlobal);
    expect(boostOf("const")).toBe(RANK_TIER.keyword);
  });

  it("demotes a deprecated entry below its own tier", () => {
    const deprecatedGlobal: TsCompletionEntry = { name: "escape", kind: "function", sortText: "z15" };
    const plainGlobal: TsCompletionEntry = { name: "encodeURI", kind: "function", sortText: "15" };
    expect(generalBoost(deprecatedGlobal)).toBeLessThan(generalBoost(plainGlobal));
    expect(generalBoost(deprecatedGlobal)).toBeLessThan(RANK_TIER.keyword);
  });

  // `Number("z15")` is NaN, and the old `-Number(sortText) || 0` turned that
  // into 0 — the best boost in the set, handed to the deprecated entries.
  it("never returns 0 for an entry TS marked deprecated", () => {
    expect(generalBoost({ name: "x", kind: "var", sortText: "z15" })).not.toBe(0);
  });

  it("stamps a boost on every entry, contextual pass or not", () => {
    const ranked = rankAt(`const z = cir`);
    expect(ranked.entries.every((entry) => typeof entry.boost === "number")).toBe(true);
  });
});
