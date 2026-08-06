import { describe, expect, it } from "vitest";
import { parseSearchQuery } from "../src/search/query";

describe("parseSearchQuery", () => {
  it("returns the whole input as query text when there are no filter tokens", () => {
    expect(parseSearchQuery("rust async")).toEqual({
      query: "rust async",
      filters: {},
    });
  });

  it("extracts a single known filter", () => {
    expect(parseSearchQuery("type:guide")).toEqual({
      query: "",
      filters: { type: ["guide"] },
    });
  });

  it("mixes free text with a filter in any position", () => {
    expect(parseSearchQuery("type:guide rust")).toEqual({
      query: "rust",
      filters: { type: ["guide"] },
    });
    expect(parseSearchQuery("rust type:guide")).toEqual({
      query: "rust",
      filters: { type: ["guide"] },
    });
  });

  it("accumulates repeated keys into multiple values", () => {
    expect(parseSearchQuery("tag:rust tag:go")).toEqual({
      query: "",
      filters: { tag: ["rust", "go"] },
    });
  });

  it("composes multiple distinct filter keys", () => {
    expect(parseSearchQuery("type:guide heat:cast facet:how-to")).toEqual({
      query: "",
      filters: {
        type: ["guide"],
        heat: ["cast"],
        facet: ["how-to"],
      },
    });
  });

  it("leaves unknown keys in the text query untouched", () => {
    expect(parseSearchQuery("author:jane type:guide")).toEqual({
      query: "author:jane",
      filters: { type: ["guide"] },
    });
  });

  it("supports quoted values containing spaces", () => {
    expect(parseSearchQuery('tag:"machine learning"')).toEqual({
      query: "",
      filters: { tag: ["machine learning"] },
    });
  });

  it("matches filter keys case-insensitively but keeps values as typed", () => {
    expect(parseSearchQuery("Type:Guide")).toEqual({
      query: "",
      filters: { type: ["Guide"] },
    });
  });

  it("collapses leftover whitespace after stripping filter tokens", () => {
    expect(parseSearchQuery("  rust   type:guide   async  ")).toEqual({
      query: "rust async",
      filters: { type: ["guide"] },
    });
  });

  it("returns an empty query and no filters for an empty string", () => {
    expect(parseSearchQuery("")).toEqual({ query: "", filters: {} });
  });

  it("ignores a trailing colon with no value", () => {
    expect(parseSearchQuery("type:")).toEqual({
      query: "type:",
      filters: {},
    });
  });

  it("leaves a filter-shaped token inside a path untouched", () => {
    expect(parseSearchQuery("docs/type:guide")).toEqual({
      query: "docs/type:guide",
      filters: {},
    });
  });

  it("leaves a filter-shaped token inside a schemeless URL untouched", () => {
    expect(parseSearchQuery("www.example.com/type:guide")).toEqual({
      query: "www.example.com/type:guide",
      filters: {},
    });
  });

  it("leaves an unmatched quote in the text query", () => {
    expect(parseSearchQuery('tag:"machine learning')).toEqual({
      query: 'tag:"machine learning',
      filters: {},
    });
  });

  it("leaves a quoted token with trailing characters in the text query", () => {
    expect(parseSearchQuery('tag:"a b"x rust')).toEqual({
      query: 'tag:"a b"x rust',
      filters: {},
    });
  });
});
