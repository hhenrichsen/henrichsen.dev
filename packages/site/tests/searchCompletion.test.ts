import { describe, expect, it } from "vitest";
import { clearsSearch, ghostFor } from "../src/search/completion";
import type { SearchVocabulary } from "../src/search/vocabulary";

const vocabulary: SearchVocabulary = {
  values: {
    type: ["blog", "guide", "cookbook", "lecture", "snippet"],
    heat: ["molten", "cooling", "cast"],
    facet: ["tutorial", "how-to", "reference", "explanation"],
    tag: ["astro", "motion-canvas", "rust"],
  },
  documents: 3,
  indexDate: "2026.08.28",
};

describe("ghostFor", () => {
  it("completes a partial key with the key and its leading value", () => {
    expect(ghostFor("hea", vocabulary)).toBe("t:cast");
  });

  it("offers the leading value once the key is whole", () => {
    expect(ghostFor("heat", vocabulary)).toBe(":cast");
  });

  it("completes a value against the key already typed", () => {
    expect(ghostFor("heat:mol", vocabulary)).toBe("ten");
    expect(ghostFor("tag:mo", vocabulary)).toBe("tion-canvas");
  });

  it("ranks prefix matches shortest first, then alphabetically", () => {
    // cast(4) before cooling(7); tag before type at equal length, and its
    // own shortest tag leads.
    expect(ghostFor("heat:c", vocabulary)).toBe("ast");
    expect(ghostFor("t", vocabulary)).toBe("ag:rust");
  });

  it("only looks at the word the caret follows", () => {
    expect(ghostFor("type:guide hea", vocabulary)).toBe("t:cast");
  });

  it("offers nothing for an empty word, an unknown key, or an exhausted value", () => {
    expect(ghostFor("", vocabulary)).toBe("");
    expect(ghostFor("type:guide ", vocabulary)).toBe("");
    expect(ghostFor("author:ja", vocabulary)).toBe("");
    expect(ghostFor("heat:cast", vocabulary)).toBe("");
    expect(ghostFor("zz", vocabulary)).toBe("");
  });

  it("stays out of a quoted value", () => {
    expect(ghostFor('tag:"motion ca', vocabulary)).toBe("");
  });

  it("matches case-insensitively and completes in the vocabulary's own case", () => {
    expect(ghostFor("HEAT:MOL", vocabulary)).toBe("ten");
  });
});

describe("clearsSearch", () => {
  it("leaves search only when the query is already empty", () => {
    expect(clearsSearch("")).toBe(true);
    expect(clearsSearch("type:guide")).toBe(false);
    expect(clearsSearch(" ")).toBe(false);
  });
});
