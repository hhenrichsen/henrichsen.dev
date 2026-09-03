import { describe, expect, it } from "vitest";
import { assertNoReservedRoutes, reservedRouteOffenders } from "../src/draft/reservedRoutes";

const BUILT = ["/", "/blog/2026/roots/", "/guide/garden-demo/", "/search/"];

describe("the /d/ reservation", () => {
  it("passes a build that claims none of it", () => {
    expect(reservedRouteOffenders(BUILT)).toEqual([]);
    expect(() => assertNoReservedRoutes(BUILT)).not.toThrow();
  });

  it("names every route that would shadow a share link", () => {
    expect(reservedRouteOffenders([...BUILT, "/d/notes/", "/d/"])).toEqual(["/d/", "/d/notes/"]);
  });

  it("fails the build on an offender", () => {
    expect(() => assertNoReservedRoutes([...BUILT, "/d/notes/"])).toThrow("/d/notes/");
  });
});
