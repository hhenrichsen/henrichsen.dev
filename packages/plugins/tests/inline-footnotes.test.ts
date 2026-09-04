import { describe, expect, it } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMath from "remark-math";
import type { Paragraph, PhrasingContent, Root, Text } from "mdast";
import { isInlineFootnote, splitInlineFootnotes, splitNoteName } from "../src/inline-footnotes";
import type { InlineFootnote } from "../src/inline-footnotes";

function phrasing(source: string): PhrasingContent[] {
  const tree = unified().use(remarkParse).use(remarkMath).parse(source) as Root;
  return (tree.children[0] as Paragraph).children;
}

function split(source: string): PhrasingContent[] {
  return splitInlineFootnotes(phrasing(source));
}

function notes(nodes: PhrasingContent[]): InlineFootnote[] {
  return nodes.filter(isInlineFootnote) as unknown as InlineFootnote[];
}

function text(nodes: PhrasingContent[]): string {
  return nodes
    .map((node) => (node.type === "text" ? node.value : `<${node.type}>`))
    .join("");
}

describe("splitInlineFootnotes", () => {
  it("lifts a note out at the exact position it was typed", () => {
    const out = split("Before^[the note] after.");
    expect(text(out)).toBe("Before<inlineFootnote> after.");
    expect(text(notes(out)[0].children)).toBe("the note");
  });

  it("takes several notes from one text run in order", () => {
    const out = split("a^[one] b^[two] c");
    expect(notes(out).map((note) => text(note.children))).toEqual(["one", "two"]);
    expect(text(out)).toBe("a<inlineFootnote> b<inlineFootnote> c");
  });

  it("counts bracket depth, so a note may hold brackets of its own", () => {
    const out = split("x^[see a[0] and b[1]] y");
    expect(text(notes(out)[0].children)).toBe("see a[0] and b[1]");
    expect(text(out)).toBe("x<inlineFootnote> y");
  });

  it("spans sibling nodes to close, keeping the markup between them", () => {
    const out = split("x^[see [the page](https://example.test) for more] y");
    const [note] = notes(out);
    expect(note.children.map((child) => child.type)).toEqual(["text", "link", "text"]);
  });

  it("leaves an unclosed opener as literal text", () => {
    const out = split("nothing ^[ closes this");
    expect(notes(out)).toHaveLength(0);
    expect(text(out)).toBe("nothing ^[ closes this");
  });

  it("still finds a later note when an earlier opener never closes", () => {
    const out = split("^[ open, then ^[a real note] here");
    expect(notes(out).map((note) => text(note.children))).toEqual(["a real note"]);
  });

  it("never matches inside inline code", () => {
    const out = split("a `x^[y]` b");
    expect(notes(out)).toHaveLength(0);
    expect(out.map((node) => node.type)).toEqual(["text", "inlineCode", "text"]);
  });

  it("never matches inside inline math", () => {
    const out = split("a $x^[y]$ b");
    expect(notes(out)).toHaveLength(0);
    expect(out.map((node) => node.type)).toEqual(["text", "inlineMath", "text"]);
  });

  it("takes a note that sits inside emphasis", () => {
    const out = split("a *stressed^[why]* b");
    expect(notes(out)).toHaveLength(0);
    const emphasis = out[1];
    if (emphasis.type !== "emphasis") throw new Error("expected emphasis");
    expect(notes(emphasis.children).map((note) => text(note.children))).toEqual(["why"]);
  });

  it("leaves a nested opener as the text the author typed", () => {
    const out = split("a^[outer ^[inner] tail] b");
    expect(text(notes(out)[0].children)).toBe("outer ^[inner] tail");
  });

  it("reads an inline formula in the body as its own node", () => {
    const out = split("The bound^[Holds when $n > 0$.] is tight.");
    const [note] = notes(out);
    expect(note.children.map((child) => child.type)).toEqual(["text", "inlineMath", "text"]);
  });
});

describe("splitNoteName", () => {
  const body = (value: string): PhrasingContent[] => [{ type: "text", value } as Text];

  it("takes a one-word kicker", () => {
    const { name, body: rest } = splitNoteName(body("Sources: two of them."));
    expect(name && text(name)).toBe("Sources");
    expect(text(rest)).toBe("two of them.");
  });

  it("takes a kicker of up to four words", () => {
    const { name } = splitNoteName(body("On the copyright question: it depends."));
    expect(name && text(name)).toBe("On the copyright question");
  });

  it("rejects a fifth word — the whole run stays body text", () => {
    const { name, body: rest } = splitNoteName(body("On the second copyright question: it depends."));
    expect(name).toBeUndefined();
    expect(text(rest)).toBe("On the second copyright question: it depends.");
  });

  it("needs a space after the colon", () => {
    const { name } = splitNoteName(body("http://example.test:8080 is the port."));
    expect(name).toBeUndefined();
  });

  it("keeps the markup that follows the kicker", () => {
    const { name, body: rest } = splitNoteName(phrasing("Name: see *this*."));
    expect(name && text(name)).toBe("Name");
    expect(rest.map((node) => node.type)).toEqual(["text", "emphasis", "text"]);
  });

  it("leaves a kicker with no body of its own as plain text", () => {
    const { name } = splitNoteName(body("Nothing after this: "));
    expect(name).toBeUndefined();
  });

  it("leaves content that opens with markup alone", () => {
    const { name } = splitNoteName(phrasing("*Name*: the body."));
    expect(name).toBeUndefined();
  });
});
