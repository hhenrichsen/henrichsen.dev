import { describe, it, expect } from "vitest";
import {
  blankCode,
  extractSentence,
  headingSlug,
  isAssetRef,
  scanWikilinks,
  wikilinkLabel,
} from "../src/wikilink";

describe("scanWikilinks", () => {
  it("reads the four authoring forms", () => {
    const refs = scanWikilinks(
      "a [[slug]] b [[slug|text]] c [[slug#Some Heading]] d [[slug#Some Heading|text]]",
    );
    expect(refs.map((r) => [r.slug, r.heading, r.alias])).toEqual([
      ["slug", undefined, undefined],
      ["slug", undefined, "text"],
      ["slug", "Some Heading", undefined],
      ["slug", "Some Heading", "text"],
    ]);
    expect(refs.every((r) => !r.embed)).toBe(true);
  });

  it("marks the embed form and keeps offsets over the whole match", () => {
    const source = "see ![[slug#H]] here";
    const [ref] = scanWikilinks(source);
    expect(ref.embed).toBe(true);
    expect(source.slice(ref.start, ref.end)).toBe("![[slug#H]]");
  });

  it("ignores an empty target", () => {
    expect(scanWikilinks("[[]] [[ ]] [[|x]]")).toEqual([]);
  });

  it("treats an attachment name as an attachment, not an entry", () => {
    const [image, entry] = scanWikilinks("![[Pasted image 20240902.png]] [[real-post]]");
    expect(isAssetRef(image)).toBe(true);
    expect(isAssetRef(entry)).toBe(false);
  });
});

describe("wikilinkLabel", () => {
  it("prefers the alias, then the heading, then the target title", () => {
    const [alias, heading, plain] = scanWikilinks("[[s|A]] [[s#H]] [[s]]");
    expect(wikilinkLabel(alias, "Title")).toBe("A");
    expect(wikilinkLabel(heading, "Title")).toBe("§ H");
    expect(wikilinkLabel(plain, "Title")).toBe("Title");
    expect(wikilinkLabel(plain)).toBe("s");
  });
});

describe("headingSlug", () => {
  it("matches the ids rehype-slug mints", () => {
    expect(headingSlug("Expressive Code")).toBe("expressive-code");
    expect(headingSlug("Code/result split")).toBe("coderesult-split");
    expect(headingSlug("§ Grafting")).toBe("-grafting");
  });
});

describe("blankCode", () => {
  it("blanks fenced blocks and inline spans without moving any other byte", () => {
    const source = ["[[kept]]", "", "```md", "[[fenced]]", "```", "", "`[[inline]]` [[also-kept]]"].join(
      "\n",
    );
    const blanked = blankCode(source);
    expect(blanked).toHaveLength(source.length);
    expect(scanWikilinks(blanked).map((r) => r.slug)).toEqual(["kept", "also-kept"]);
    const [kept] = scanWikilinks(blanked);
    expect(source.slice(kept.start, kept.end)).toBe("[[kept]]");
  });
});

describe("extractSentence", () => {
  const quote = (source: string) => {
    const [ref] = scanWikilinks(source);
    return extractSentence(source, ref, "LINK");
  };

  it("cuts at the terminators either side of the link", () => {
    expect(quote("One. Two [[t]] three. Four.")).toEqual({
      before: "Two",
      link: "LINK",
      after: "three.",
    });
  });

  it("stops at the paragraph, not at a terminator in the next one", () => {
    expect(quote("Before.\n\nA [[t]] b\n\nAfter.")).toEqual({
      before: "A",
      link: "LINK",
      after: "b",
    });
  });

  it("collapses line breaks and strips inline markdown around the link", () => {
    expect(quote("The **bold** [[t]] and a [ref](/x)\nover two lines.")).toEqual({
      before: "The bold",
      link: "LINK",
      after: "and a ref over two lines.",
    });
  });

  it("renders another wikilink in the same sentence as its own display text", () => {
    expect(quote("See [[t]] and [[other|the other one]] too.")).toEqual({
      before: "See",
      link: "LINK",
      after: "and the other one too.",
    });
  });

  it("returns empty runs for a link that is the whole paragraph", () => {
    expect(quote("Before.\n\n[[t]]\n\nAfter.")).toEqual({
      before: "",
      link: "LINK",
      after: "",
    });
  });
});
