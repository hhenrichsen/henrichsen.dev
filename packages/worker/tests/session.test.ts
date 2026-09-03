import { describe, expect, it } from "vitest";
import {
  SESSION_MAX_AGE,
  csrfHolds,
  csrfToken,
  isOwner,
  readSessionValue,
  signSession,
} from "../src/session";

const SECRET = "a-secret";
const OTHER = "another-secret";
const NOW = Date.UTC(2026, 8, 1);
const IAT = Math.floor(NOW / 1000);

describe("a signed session", () => {
  it("reads back what it carried", async () => {
    const value = await signSession(SECRET, { sub: "github:1234", iat: IAT });
    expect(await readSessionValue(SECRET, value, NOW)).toEqual({ sub: "github:1234", iat: IAT });
  });

  it("names its issuer in the subject and nowhere else", async () => {
    const value = await signSession(SECRET, { sub: "stripe:cus_9", iat: IAT });
    expect((await readSessionValue(SECRET, value, NOW))?.sub).toBe("stripe:cus_9");
  });

  it("is refused when the signature was made with another secret", async () => {
    const value = await signSession(OTHER, { sub: "github:1234", iat: IAT });
    expect(await readSessionValue(SECRET, value, NOW)).toBeNull();
  });

  it("is refused when the payload is edited under the signature", async () => {
    const value = await signSession(SECRET, { sub: "github:1234", iat: IAT });
    const forged = `${await signSession(SECRET, { sub: "github:9", iat: IAT })
      .then((other) => other.slice(0, other.lastIndexOf(".")))}${value.slice(value.lastIndexOf("."))}`;
    expect(await readSessionValue(SECRET, forged, NOW)).toBeNull();
  });

  it("is refused when it is missing, empty, or not a session at all", async () => {
    expect(await readSessionValue(SECRET, null, NOW)).toBeNull();
    expect(await readSessionValue(SECRET, "", NOW)).toBeNull();
    expect(await readSessionValue(SECRET, "no-dot", NOW)).toBeNull();
    expect(await readSessionValue(SECRET, `${btoa("{}")}.x`, NOW)).toBeNull();
  });

  it("is refused once it is older than its life", async () => {
    const old = await signSession(SECRET, { sub: "github:1234", iat: IAT - SESSION_MAX_AGE - 1 });
    expect(await readSessionValue(SECRET, old, NOW)).toBeNull();
    const fresh = await signSession(SECRET, { sub: "github:1234", iat: IAT - SESSION_MAX_AGE + 60 });
    expect(await readSessionValue(SECRET, fresh, NOW)).not.toBeNull();
  });

  it("is refused when it claims to have been issued in the future", async () => {
    const ahead = await signSession(SECRET, { sub: "github:1234", iat: IAT + 3600 });
    expect(await readSessionValue(SECRET, ahead, NOW)).toBeNull();
  });
});

describe("the csrf token", () => {
  it("holds only for the session it was minted for", async () => {
    const mine = await signSession(SECRET, { sub: "github:1234", iat: IAT });
    const theirs = await signSession(SECRET, { sub: "github:9", iat: IAT });
    const token = await csrfToken(SECRET, mine);
    expect(await csrfHolds(SECRET, mine, token)).toBe(true);
    expect(await csrfHolds(SECRET, theirs, token)).toBe(false);
    expect(await csrfHolds(SECRET, mine, null)).toBe(false);
    expect(await csrfHolds(SECRET, mine, "not-a-token")).toBe(false);
  });
});

describe("the owner list", () => {
  it("reads a comma list and ignores the spaces around it", () => {
    expect(isOwner("github:1234, github:5678", "github:5678")).toBe(true);
    expect(isOwner("github:1234", "github:12345")).toBe(false);
    expect(isOwner("", "github:1234")).toBe(false);
  });
});
