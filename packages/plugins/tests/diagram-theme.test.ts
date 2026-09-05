import { describe, it, expect } from "vitest";
import {
  DIAGRAM_TOKENS,
  addAccessibleLabels,
  applyIdPrefix,
  findUnmappedColors,
  namespaceIds,
  processDiagramSvg,
  rewriteSentinels,
  stripCornerRadii,
  stripFixedSize,
  stripShadows,
  withHotClass,
} from "../src/diagrams/theme";

describe("rewriteSentinels", () => {
  it("maps a sentinel hex to its site token", () => {
    const out = rewriteSentinels(`<rect fill="${DIAGRAM_TOKENS.nodeFill.sentinel}"/>`);
    expect(out).toBe('<rect fill="var(--dia-node-fill)"/>');
  });

  it("maps the rgb() form khroma emits", () => {
    expect(rewriteSentinels("fill:rgb(1, 15, 2)")).toBe("fill:var(--dia-stroke)");
  });

  it("expresses a translucent sentinel as a color-mix against the token", () => {
    expect(rewriteSentinels("background-color:rgba(1, 15, 7, 0.5)")).toBe(
      "background-color:color-mix(in srgb, var(--dia-ground) 50%, transparent)",
    );
  });

  it("maps the colors mermaid hardcodes outside its theme", () => {
    expect(rewriteSentinels('stroke="#000000" fill="#eaeaea" stroke="#666"')).toBe(
      'stroke="var(--dia-line)" fill="var(--dia-node-fill)" stroke="var(--dia-stroke)"',
    );
  });

  it("does not read the leading half of a longer hex as a short one", () => {
    expect(rewriteSentinels('fill="#000fff"')).toBe('fill="#000fff"');
  });

  it("hands the measured font stack back to the page, however mermaid quoted it", () => {
    const stack = "'Ellograph CF', monospace";
    expect(rewriteSentinels("font-family:'Ellograph CF', monospace;", stack)).toBe(
      "font-family:var(--dia-font);",
    );
    expect(rewriteSentinels('font-family:"Ellograph CF", monospace;', stack)).toBe(
      "font-family:var(--dia-font);",
    );
  });
});

describe("namespaceIds", () => {
  const SVG =
    '<svg id="root"><style>#root .node{fill:red}</style>' +
    '<defs><marker id="arrowhead"/></defs>' +
    '<path marker-end="url(#arrowhead)"/><a href="#root"/></svg>';

  it("prefixes every id and every reference to one", () => {
    const out = namespaceIds(SVG, "P-");
    expect(out).toContain('id="P-root"');
    expect(out).toContain('id="P-arrowhead"');
    expect(out).toContain("url(#P-arrowhead)");
    expect(out).toContain('href="#P-root"');
    expect(out).toContain("#P-root .node");
  });

  it("keeps two copies of one diagram on a page apart", () => {
    const stored = namespaceIds(SVG);
    const first = applyIdPrefix(stored, "a-");
    const second = applyIdPrefix(stored, "b-");
    expect(first).toContain('id="a-arrowhead"');
    expect(second).toContain('id="b-arrowhead"');
    expect(first).not.toContain("b-");
  });

  it("does not re-prefix an id that is a substring of a longer one", () => {
    const out = namespaceIds('<svg id="a"><g id="ab"/><path fill="url(#ab)"/></svg>', "P-");
    expect(out).toContain('id="P-ab"');
    expect(out).toContain("url(#P-ab)");
  });
});

describe("stripFixedSize", () => {
  it("drops the pinned size and keeps the viewBox", () => {
    const out = stripFixedSize(
      '<svg width="340" height="120" style="max-width: 340px;" viewBox="0 0 340 120"><rect width="10"/></svg>',
    );
    expect(out).toBe('<svg viewBox="0 0 340 120"><rect width="10"/></svg>');
  });
});

describe("stripCornerRadii", () => {
  it("squares rect corners without touching other geometry", () => {
    expect(stripCornerRadii('<rect x="0" rx="5" ry="5"/><ellipse rx="9" ry="4"/>')).toBe(
      '<rect x="0"/><ellipse rx="9" ry="4"/>',
    );
  });
});

describe("stripShadows", () => {
  it("removes shadow filters, their references and their declarations", () => {
    const out = stripShadows(
      '<defs><filter id="drop"><feDropShadow flood-color="#000000"/></filter></defs>' +
        '<g filter="url(#drop)"/><style>.n{filter:drop-shadow(1px 2px 2px rgba(185,185,185,1));box-shadow:0 8px 16px rgba(0,0,0,0.2);fill:red}</style>',
    );
    expect(out).toBe('<defs></defs><g/><style>.n{fill:red}</style>');
  });
});

describe("addAccessibleLabels", () => {
  it("names the figure from the fence meta and drops mermaid's own role", () => {
    const out = addAccessibleLabels(
      '<svg role="graphics-document document" aria-roledescription="flowchart"><g/></svg>',
      { title: "Request path", description: "The backend & co." },
      "P-",
    );
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-labelledby="P-title P-desc"');
    expect(out).toContain('<title id="P-title">Request path</title>');
    expect(out).toContain('<desc id="P-desc">The backend &amp; co.</desc>');
    expect(out).not.toContain("graphics-document");
  });

  it("leaves an unlabelled diagram alone", () => {
    expect(addAccessibleLabels("<svg><g/></svg>", {})).toBe("<svg><g/></svg>");
  });
});

describe("findUnmappedColors", () => {
  it("reports a color the sentinel rewrite could not place", () => {
    expect(findUnmappedColors('<rect fill="#abcdef" stroke="var(--dia-stroke)"/>')).toEqual([
      "#abcdef",
    ]);
  });
});

describe("processDiagramSvg", () => {
  it("stores the artifact unlabelled, so occurrences can name it themselves", () => {
    const out = processDiagramSvg(
      '<svg id="r" role="graphics-document"><rect fill="var(--dia-node-fill)"/></svg>',
    );
    expect(out).not.toContain("<title");
    expect(out).not.toContain("aria-labelledby");
  });

  it("fails loudly rather than shipping a color the theme cannot follow", () => {
    expect(() => processDiagramSvg('<svg id="r"><rect fill="#abcdef"/></svg>')).toThrow(
      /Unmapped colors/,
    );
  });
});

describe("withHotClass", () => {
  it("puts the hot classDef in scope for a flowchart", () => {
    expect(withHotClass("flowchart LR\n  a --> b")).toContain("classDef hot");
    expect(withHotClass("%% a note\ngraph TD\n  a --> b")).toContain("classDef hot");
  });

  it("leaves a grammar without classDef untouched", () => {
    const source = "sequenceDiagram\n  A->>B: hi";
    expect(withHotClass(source)).toBe(source);
  });
});
