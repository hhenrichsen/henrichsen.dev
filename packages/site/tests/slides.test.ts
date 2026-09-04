import { describe, expect, it } from "vitest";
import {
  applyElementAnnotations,
  buildDeck,
  hasSlideMarkers,
  slidePosition,
  slideTotal,
  subsectionsOf,
} from "../src/util/slides";
import { moveEdge } from "../src/slides/deck";
import { SURFACES, surfaceClose, surfaceOpen } from "@henrichsen.dev/plugins/surfaces";

const heading = (depth: number, id: string, text: string) =>
  `<h${depth} id="${id}"><a class="heading-anchor" href="#${id}">${"#".repeat(depth)}</a>` +
  `<span class="heading-text">${text}</span></h${depth}>`;

describe("hasSlideMarkers", () => {
  it("finds markers on their own line", () => {
    expect(hasSlideMarkers("a\n\n<!-- slide -->\n\nb")).toBe(true);
    expect(hasSlideMarkers("a\n\n <!-- vslide -->\n\nb")).toBe(true);
  });

  it("ignores prose that merely mentions slides", () => {
    expect(hasSlideMarkers("I have some slides from HackUSU")).toBe(false);
    expect(hasSlideMarkers("text <!-- slide --> inline")).toBe(false);
  });
});

describe("applyElementAnnotations", () => {
  it("moves classes onto the enclosing element", () => {
    const out = applyElementAnnotations(
      '<ul><li>26 years old<!-- .element: class="fragment fade-in-then-semi-out" --></li></ul>',
    );
    expect(out).toBe('<ul><li class="fragment fade-in-then-semi-out">26 years old</li></ul>');
  });

  it("targets the preceding sibling when the comment follows one", () => {
    const out = applyElementAnnotations(
      '<li>Help maintain <a href="#">mc</a><!-- .element: class="fragment" --></li>',
    );
    expect(out).toBe('<li>Help maintain <a class="fragment" href="#">mc</a></li>');
  });

  it("merges with a class the element already carries", () => {
    const out = applyElementAnnotations('<p class="lead">x<!-- .element: class="hidden" --></p>');
    expect(out).toBe('<p class="lead hidden">x</p>');
  });

  it("drops classes the deck does not know", () => {
    const out = applyElementAnnotations('<p>x<!-- .element: class="wobble" --></p>');
    expect(out).toBe("<p>x</p>");
  });

  it("is not fooled by markup inside quoted attributes", () => {
    const out = applyElementAnnotations(
      '<p title="a > b">x<!-- .element: class="fragment" --></p>',
    );
    expect(out).toBe('<p class="fragment" title="a > b">x</p>');
  });

  it("writes two annotations on one element as a single class list", () => {
    const out = applyElementAnnotations(
      '<ul><!-- .element: class="fragment" --><!-- .element: class="hidden" --><li>x</li></ul>',
    );
    expect(out).toBe('<ul class="fragment hidden"><li>x</li></ul>');
  });
});

describe("buildDeck", () => {
  const html = [
    heading(1, "l01", "01 - Priorities"),
    "<p><em>by Hunter</em></p>",
    "<!-- vslide -->",
    "<!-- vslide -->",
    heading(2, "pre", "Pre-Lecture"),
    "<p>Notes below are speaker-only.</p>",
    "<!-- notes -->",
    "<p>Say this out loud.</p>",
    "<!-- slide -->",
    heading(2, "intro", "Intro"),
    "<!-- vslide -->",
    '<!-- .slide: class="text-heavy" -->',
    heading(3, "hunter", "Introducing Hunter"),
    '<ul><li>a<!-- .element: class="fragment" --></li></ul>',
    "<!-- vslide -->",
    "<p>No heading here.</p>",
  ].join("\n");

  const deck = buildDeck(html);
  const slides = deck.tracks.flatMap((track) => track.slides);

  it("drops empty slides and counts the rest", () => {
    expect(deck.total).toBe(5);
    expect(deck.tracks.map((track) => track.slides.length)).toEqual([2, 3]);
  });

  it("numbers deep links by track and vertical", () => {
    expect(slides.map((slide) => slide.id)).toEqual(["1.1", "1.2", "2.1", "2.2", "2.3"]);
  });

  it("keeps speaker notes out of the slide", () => {
    expect(slides[1].html).not.toContain("Say this out loud");
    expect(slides[1].notes).toContain("Say this out loud");
  });

  it("reads the deck's first slide as the title", () => {
    expect(slides[0].kind).toBe("title");
  });

  it("reads a heading-only track opener as a divider", () => {
    expect(slides[2].kind).toBe("divider");
    expect(slides[2].heading?.text).toBe("Intro");
  });

  it("carries slide classes from the .slide annotation", () => {
    expect(slides[3].classes).toEqual(["text-heavy"]);
    expect(slides[3].html).not.toContain(".slide:");
  });

  it("names the section path without the lecture's own title", () => {
    expect(slides[3].context.map((entry) => entry.text)).toEqual(["Intro"]);
    expect(slides[4].context.map((entry) => entry.text)).toEqual([
      "Intro",
      "Introducing Hunter",
    ]);
  });

  it("promotes element annotations to real classes", () => {
    expect(slides[3].html).toContain('class="fragment"');
  });

  it("gives every slide a unique id", () => {
    const ids = slides.map((slide) => slide.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("empty slides", () => {
  it("hand their track boundary to the next slide a reader sees", () => {
    const deck = buildDeck(
      ["<p>a</p>", "<!-- slide -->", "<!-- vslide -->", "<p>b</p>"].join("\n"),
    );
    expect(deck.tracks.map((track) => track.slides.length)).toEqual([1, 1]);
    expect(deck.tracks[1].slides[0].html).toBe("<p>b</p>");
  });
});

describe("the rail count", () => {
  const solo = buildDeck([heading(1, "a", "A"), "<!-- slide -->", "<p>only</p>"].join("\n"));

  it("reads track of tracks when the track has no verticals", () => {
    expect(slidePosition(solo.tracks[1].slides[0], solo.tracks[1])).toBe("2");
    expect(slideTotal(solo, solo.tracks[1])).toBe("2");
  });

  it("mirrors the numerator's two-axis form in the denominator", () => {
    const stacked = buildDeck(
      [
        heading(1, "a", "A"),
        "<!-- vslide -->",
        "<p>b</p>",
        "<!-- vslide -->",
        "<p>c</p>",
        "<!-- slide -->",
        "<p>d</p>",
      ].join("\n"),
    );
    expect(slidePosition(stacked.tracks[0].slides[1], stacked.tracks[0])).toBe("1.2");
    expect(slideTotal(stacked, stacked.tracks[0])).toBe("2.3");
    expect(slideTotal(stacked, stacked.tracks[1])).toBe("2");
  });
});

describe("subsectionsOf", () => {
  const deck = buildDeck(
    [
      heading(1, "a", "A"),
      "<!-- slide -->",
      heading(2, "sec", "Section"),
      "<!-- vslide -->",
      heading(3, "one", "One"),
      "<!-- vslide -->",
      "<p>untitled</p>",
      "<!-- vslide -->",
      heading(4, "deep", "Deeper"),
      "<!-- vslide -->",
      heading(3, "two", "Two"),
    ].join("\n"),
  );

  it("counts titled direct verticals only", () => {
    expect(subsectionsOf(deck.tracks[1]).map((slide) => slide.heading?.text)).toEqual([
      "One",
      "Two",
    ]);
  });

  it("is empty for a track whose verticals are all untitled", () => {
    const bare = buildDeck(
      [heading(1, "a", "A"), "<!-- slide -->", heading(2, "s", "S"), "<!-- vslide -->", "<p>x</p>"].join(
        "\n",
      ),
    );
    expect(subsectionsOf(bare.tracks[1])).toEqual([]);
  });
});

describe("surface-tagged regions", () => {
  const deck = buildDeck(
    [
      heading(1, "a", "A"),
      "<!-- slide -->",
      "<p>shared</p>",
      `${surfaceOpen(SURFACES.presentation)}<p>staged</p>${surfaceClose(SURFACES.presentation)}`,
      `${surfaceOpen(SURFACES.notes)}<p>page</p>${surfaceClose(SURFACES.notes)}`,
    ].join("\n"),
  );

  it("keeps the deck's own regions and drops the notes page's", () => {
    const slide = deck.tracks[1].slides[0];
    expect(slide.html).toContain("staged");
    expect(slide.html).not.toContain("page");
    expect(slide.html).not.toContain("data-surface");
  });
});

describe("full-screen headings", () => {
  const deck = buildDeck(
    [
      heading(1, "a", "A"),
      "<!-- slide -->",
      heading(2, "sec", "Section"),
      "<!-- vslide -->",
      heading(3, "bare", "Bare"),
      "<!-- vslide -->",
      heading(3, "with", "With"),
      "<p>body</p>",
    ].join("\n"),
  );

  it("gives a heading-only vertical the divider treatment, not a content slide", () => {
    expect(deck.tracks[1].slides.map((slide) => slide.kind)).toEqual([
      "divider",
      "heading",
      "content",
    ]);
  });
});

describe("a slide that is one animation", () => {
  const figure = (attributes: string) =>
    `<figure class="mc-figure" data-motion-canvas="abc"${attributes}>` +
    '<div class="mc-frame"></div></figure>';

  const only = (html: string) => buildDeck(html).tracks[0].slides[0];

  it("carries the eyebrow, and the manifest's wait count as its steps", () => {
    const slide = only(figure(' data-title="deck-steps.tsx" data-mc-steps="3"'));
    expect(slide.kind).toBe("bleed");
    expect(slide.animation).toEqual({ label: "deck-steps.tsx", mode: "3 slides", steps: 3 });
  });

  it("names the mode from autoplay when the scene has no waits", () => {
    expect(only(figure(' data-caption="Deck heat" data-autoplay="true"')).animation).toEqual({
      label: "Deck heat",
      mode: "auto",
      steps: 0,
    });
    expect(only(figure(' data-caption="Deck heat"')).animation?.mode).toBe("manual");
  });

  it("stages a static scene as a plain bleed picture with no steps", () => {
    const slide = only(
      '<figure class="mc-static-figure" data-title="venn"><div class="mc-frame">' +
        '<img class="mc-still mc-still--dark" src="/posters/a.webp"></div></figure>',
    );
    expect(slide.kind).toBe("bleed");
    expect(slide.animation).toBeNull();
  });

  it("leaves other bleed slides and animations beside prose without one", () => {
    expect(only('<figure class="prose-figure"><img src="/a.png"></figure>').animation).toBeNull();
    const beside = buildDeck(`<p>Prose</p>${figure(' data-mc-steps="3"')}`).tracks[0].slides[0];
    expect(beside.kind).toBe("content");
    expect(beside.animation).toBeNull();
  });
});

describe("moveEdge", () => {
  const place = (track: number, ordinal: number) => ({ track, ordinal });

  it("reads a track change as travel across the deck", () => {
    expect(moveEdge(place(1, 0), place(2, 1))).toBe("right");
    expect(moveEdge(place(3, 8), place(2, 4))).toBe("left");
  });

  it("reads a move inside one track as travel down it", () => {
    expect(moveEdge(place(2, 4), place(2, 5))).toBe("down");
    expect(moveEdge(place(2, 5), place(2, 4))).toBe("up");
  });

  it("has no edge when the deck did not move", () => {
    expect(moveEdge(place(2, 4), place(2, 4))).toBeNull();
  });
});
