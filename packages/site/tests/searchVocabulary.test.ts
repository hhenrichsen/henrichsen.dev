import { describe, expect, it } from "vitest";
import { buildVocabulary } from "../src/search/vocabulary";
import { FACET_VALUES, HEAT_VALUES, TYPE_VALUES } from "../src/util/contentVocabulary";

const entry = (over: Record<string, unknown> = {}) => ({
  date: new Date("2026-01-01T00:00:00Z"),
  tags: [],
  ...over,
});

describe("buildVocabulary", () => {
  it("reports the closed vocabularies the schemas accept", () => {
    const { values } = buildVocabulary([], false);
    expect(values.type).toEqual([...TYPE_VALUES]);
    expect(values.heat).toEqual([...HEAT_VALUES]);
    expect(values.facet).toEqual([...FACET_VALUES]);
  });

  it("collects tags from the entries, deduplicated and sorted", () => {
    const { values } = buildVocabulary(
      [entry({ tags: ["rust", "astro"] }), entry({ tags: ["astro", "motion-canvas"] })],
      false,
    );
    expect(values.tag).toEqual(["astro", "motion-canvas", "rust"]);
  });

  it("ignores non-string tags", () => {
    const { values } = buildVocabulary([entry({ tags: ["rust", 7, null] })], false);
    expect(values.tag).toEqual(["rust"]);
  });

  it("counts and reads only published entries unless drafts are included", () => {
    const entries = [
      entry({ tags: ["published"] }),
      entry({ draft: true, tags: ["hidden"], date: new Date("2026-06-01T00:00:00Z") }),
    ];
    const published = buildVocabulary(entries, false);
    expect(published.documents).toBe(1);
    expect(published.values.tag).toEqual(["published"]);
    expect(published.indexDate).toBe("2026.01.01");

    const drafts = buildVocabulary(entries, true);
    expect(drafts.documents).toBe(2);
    expect(drafts.indexDate).toBe("2026.06.01");
  });

  it("stamps the newest date, preferring an entry's update over its publication", () => {
    const { indexDate } = buildVocabulary(
      [
        entry({ date: new Date("2026-02-03T00:00:00Z") }),
        entry({ date: "2026-01-05", updated: "2026-08-28" }),
      ],
      false,
    );
    expect(indexDate).toBe("2026.08.28");
  });

  it("leaves the stamp empty when there is nothing to index", () => {
    expect(buildVocabulary([], false)).toMatchObject({ documents: 0, indexDate: "" });
  });
});
