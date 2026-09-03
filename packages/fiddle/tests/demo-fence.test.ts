// Spec §5 (TS2322 policy): the flagship `class Pulse extends Circle { ... }`
// demo fence must lint clean under the real TS diagnostics channel, not via
// a blanket suppression — this reads the actual fence source out of the
// blog post (not a copy that could drift) and runs it through the same
// LanguageServiceHost path the worker uses.
import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import ts from "typescript";
import { compileFiddle } from "../src/compiler";
import { buildTestEnv, FIDDLE_ROOT, type TestTsEnv } from "./helpers/ts-env";

const DEMO_MDX_PATH = resolve(FIDDLE_ROOT, "../site/src/fixtures/content/blog/2026/code-frames-demo.mdx");

function extractFiddleFences(mdx: string): string[] {
  const fences: string[] = [];
  const re = /```tsx fiddle[^\n]*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(mdx))) fences.push(match[1]);
  return fences;
}

let testEnv: TestTsEnv;
let fences: string[];

describe("demo fence — TS2322 policy (spec §5)", () => {
  beforeAll(() => {
    const mdx = readFileSync(DEMO_MDX_PATH, "utf8");
    fences = extractFiddleFences(mdx);
    testEnv = buildTestEnv();
  }, 60_000);

  it("the blog post actually has fiddle fences to check (guards against a silent extraction miss)", () => {
    expect(fences.length).toBeGreaterThanOrEqual(2);
  });

  it("every fiddle fence uses the canonical `interface *Props extends CircleProps` pattern, not a bare class", () => {
    for (const fence of fences) {
      if (!fence.includes("extends Circle")) continue;
      expect(fence).toMatch(/interface \w+Props extends CircleProps/);
      expect(fence).toMatch(/public constructor\(props: \w+Props\)/);
    }
  });

  it("every fiddle fence produces zero TS diagnostics", () => {
    fences.forEach((fence, index) => {
      const fileName = `/fiddles/demo-fence-${index}/index.tsx`;
      testEnv.env.createFile(fileName, fence);
      const diagnostics = [
        ...testEnv.env.languageService.getSyntacticDiagnostics(fileName),
        ...testEnv.env.languageService.getSemanticDiagnostics(fileName),
      ];
      expect(
        diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
        `fence #${index} should lint clean`,
      ).toEqual([]);
    });
  });

  it("every fiddle fence also compiles clean through the Babel channel (blocking diagnostics)", () => {
    for (const fence of fences) {
      const { diagnostics } = compileFiddle(fence, {
        extraSpecifiers: ["@canvas-commons/core", "@canvas-commons/2d", "@canvas-commons/2d/jsx-runtime"],
      });
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    }
  });

  it("`<Pulse amount={80}/>` (the exact JSX usage in the fence) type-checks with the canonical props pattern", () => {
    const source = `import { initial, signal, Circle, makeScene2D } from "@canvas-commons/2d";
import type { CircleProps } from "@canvas-commons/2d";
import { createRef } from "@canvas-commons/core";
import type { SignalValue, SimpleSignal } from "@canvas-commons/core";

interface PulseProps extends CircleProps {
  amount?: SignalValue<number>;
}

class Pulse extends Circle {
  @initial(80)
  @signal()
  public declare readonly amount: SimpleSignal<number, this>;

  public constructor(props: PulseProps) {
    super(props);
  }
}

export default makeScene2D(function* (view) {
  const pulse = createRef<Pulse>();
  view.add(<Pulse ref={pulse} amount={80} />);
});
`;
    const fileName = "/fiddles/pulse-usage/index.tsx";
    testEnv.env.createFile(fileName, source);
    const diagnostics = testEnv.env.languageService.getSemanticDiagnostics(fileName);
    expect(diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual([]);
  });
});
