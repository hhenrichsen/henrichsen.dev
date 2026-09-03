import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import type { Root } from "mdast";
import { remarkTour } from "../src/tour";
import { plates } from "./plates";

async function run(source: string): Promise<{ html: string[]; warnings: string[] }> {
  const warnings: string[] = [];
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkTour, { onWarning: (message: string) => warnings.push(message) });
  const tree = processor.parse(source) as Root;
  const transformed = (await processor.run(tree)) as Root;
  return { html: plates(transformed), warnings };
}

// The turn-11 shape: a fold over the import, a step that swaps a racy length
// check for an atomic reservation, and a closing step.
const TOUR = [
  ":::tour",
  '```ts title="join.ts"',
  'import { lobbies } from "./lobbies";',
  "export async function join(game, player) {",
  "  const lobby = await lobbies.get(game.id);",
  "  if (lobby.players.length >= game.capacity) throw new LobbyFull();",
  "  const seat = await lobby.reserveSeat(player.id);",
  "  if (!seat) throw new LobbyFull();",
  "  return lobby.commit(seat);",
  "}",
  "```",
  "",
  "1. `collapse={1} {2-3}` The join path opens by reading the lobby.",
  "2. `del={4} ins={5-6} focus={4-6}` Reserve the seat `atomically`.",
  "3. `{7}` Commit returns the seat.",
  ":::",
].join("\n");

function views(html: string): string[] {
  return html.split('<div class="code-tour__view"').slice(1);
}

describe("remarkTour", () => {
  it("replaces the directive with one figure.code-tour carrying its step count", async () => {
    const { html, warnings } = await run(TOUR);
    expect(warnings).toEqual([]);
    expect(html).toHaveLength(1);
    expect(html[0]).toContain('<figure class="code-tour" data-tour data-tour-steps="3"');
    expect(html[0]).toContain('<span class="code-tour__title">join.ts</span>');
    expect(html[0]).toContain("TOUR <span data-tour-count>3 / 3</span>");
  });

  it("ships every step as its own view, with only the final one visible", async () => {
    const [html] = (await run(TOUR)).html;
    const parts = views(html);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatch(/^ data-step="1" hidden>/);
    expect(parts[1]).toMatch(/^ data-step="2" hidden>/);
    expect(parts[2]).toMatch(/^ data-step="3">/);
  });

  it("holds a line back until the step that inserts it, and drops it after the step that deletes it", async () => {
    const [html] = (await run(TOUR)).html;
    const [first, second, third] = views(html);
    expect(first).toContain('data-line="4"');
    expect(first).not.toContain('data-line="5"');
    expect(second).toContain('data-line="4"');
    expect(second).toContain('data-line="5"');
    expect(third).not.toContain('data-line="4"');
    expect(third).toContain('data-line="5"');
  });

  it("marks the diff step with the ± gutter and fades what is out of focus", async () => {
    const [html] = (await run(TOUR)).html;
    const [, second, third] = views(html);
    expect(second).toMatch(/data-line="4"[^>]*data-del="true"/);
    expect(second).toMatch(/data-line="5"[^>]*data-ins="true"/);
    expect(second).toMatch(/data-line="6"[^>]*data-ins="true"/);
    expect(second).toMatch(/data-line="1"[^>]*data-faded="true"/);
    expect(second).not.toMatch(/data-line="5"[^>]*data-faded="true"/);
    // The ops belong to their own step only.
    expect(third).not.toContain('data-ins="true"');
  });

  it("highlights the step's lines and folds the ranges it collapses", async () => {
    const [html] = (await run(TOUR)).html;
    const [first] = views(html);
    expect(first).toMatch(/data-line="2"[^>]*data-highlighted="true"/);
    expect(first).toContain('<span class="code-fold" data-open="false">');
    expect(first).toContain("1 line hidden");
    // The fold closes before the first line outside it.
    expect(first.indexOf("</span></span></span>")).toBeLessThan(first.indexOf('data-line="2"'));
  });

  it("renders every caption as a numbered list, so no step is lost without a script", async () => {
    const [html] = (await run(TOUR)).html;
    const list = html.slice(html.indexOf('class="code-tour__list"'));
    expect(list).toContain("The join path opens by reading the lobby.");
    expect(list).toContain("Reserve the seat <code>atomically</code>.");
    expect(list).toContain("Commit returns the seat.");
    // The footer shows the step the static plate is parked on.
    expect(html).toContain('data-tour-caption aria-live="polite">Commit returns the seat.');
  });

  it("gives every step a dot control", async () => {
    const [html] = (await run(TOUR)).html;
    expect(html).toContain('data-tour-dot="1" aria-label="Step 1 of 3"');
    expect(html).toContain('data-tour-dot="3" aria-label="Step 3 of 3"');
  });
});

describe("remarkTour — bad input degrades", () => {
  it("leaves a fence without steps alone and warns", async () => {
    const { html, warnings } = await run(
      [":::tour", "```ts", "const x = 1;", "```", ":::"].join("\n"),
    );
    expect(html).toHaveLength(0);
    expect(warnings[0]).toContain("one code fence and one ordered list");
  });

  it("leaves steps without a fence alone and warns", async () => {
    const { html, warnings } = await run([":::tour", "1. `{1}` a step", ":::"].join("\n"));
    expect(html).toHaveLength(0);
    expect(warnings).toHaveLength(1);
  });

  it("refuses a tour past the step ceiling rather than shipping the DOM", async () => {
    const steps = Array.from({ length: 13 }, (_, i) => `${i + 1}. \`{1}\` step`);
    const { html, warnings } = await run(
      [":::tour", "```ts", "const x = 1;", "```", "", ...steps, ":::"].join("\n"),
    );
    expect(html).toHaveLength(0);
    expect(warnings[0]).toContain("limited to 12 steps");
  });

  it("stays bounded on a runaway range", async () => {
    const { html } = await run(
      [
        ":::tour",
        "```ts",
        "const x = 1;",
        "```",
        "",
        "1. `{1-999999999999999}` a step",
        ":::",
      ].join("\n"),
    );
    expect(html[0].length).toBeLessThan(20000);
    expect(html[0]).not.toContain('data-highlighted="true"');
  });

  it("takes a step with no meta as a caption-only stop", async () => {
    const { html, warnings } = await run(
      [":::tour", "```ts", "const x = 1;", "```", "", "1. Just read it.", ":::"].join("\n"),
    );
    expect(warnings).toEqual([]);
    expect(html[0]).toContain("Just read it.");
    expect(html[0]).toContain('data-tour-steps="1"');
  });

  it("leaves a second fence's content alone rather than dropping it", async () => {
    const { html, warnings } = await run(
      [
        ":::tour",
        "```ts",
        "const x = 1;",
        "```",
        "",
        "1. `{1}` a step",
        "",
        "```ts",
        "const y = 2;",
        "```",
        ":::",
      ].join("\n"),
    );
    expect(html).toHaveLength(0);
    expect(warnings[0]).toContain("nothing else");
  });

  it("leaves prose beside the steps alone rather than dropping it", async () => {
    const { html, warnings } = await run(
      [
        ":::tour",
        "```ts",
        "const x = 1;",
        "```",
        "",
        "1. `{1}` a step",
        "",
        "A paragraph the tour would have swallowed.",
        ":::",
      ].join("\n"),
    );
    expect(html).toHaveLength(0);
    expect(warnings[0]).toContain("nothing else");
  });

  it("leaves a non-tour directive untouched", async () => {
    const { html } = await run([":::note", "some content", ":::"].join("\n"));
    expect(html).toHaveLength(0);
  });
});
