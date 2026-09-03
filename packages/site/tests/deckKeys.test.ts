// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { controlClaimsKey, fragmentId } from "../src/slides/deck";

function element(tag: string, attributes: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

describe("fragmentId", () => {
  it("reads the id a well-formed fragment names", () => {
    expect(fragmentId("#3.2")).toBe("3.2");
    expect(fragmentId("#a%20b")).toBe("a b");
  });

  it("names nothing rather than throwing on a malformed escape", () => {
    expect(fragmentId("#%")).toBe("");
    expect(fragmentId("#%E0%A4%A")).toBe("");
  });
});

describe("controlClaimsKey", () => {
  it("leaves the deck every key the stage is focused on", () => {
    const stage = element("div");
    for (const key of [" ", "ArrowRight", "Home"]) {
      expect(controlClaimsKey(stage, key)).toBe(false);
    }
  });

  it("gives a button its own Space, and nothing else", () => {
    const button = element("button", { type: "button" });
    expect(controlClaimsKey(button, " ")).toBe(true);
    expect(controlClaimsKey(button, "ArrowRight")).toBe(false);
  });

  it("gives a slider the arrows, and Space to the deck", () => {
    const slider = element("div", { role: "slider", tabindex: "0" });
    expect(controlClaimsKey(slider, "ArrowRight")).toBe(true);
    expect(controlClaimsKey(slider, "End")).toBe(true);
    expect(controlClaimsKey(slider, " ")).toBe(false);
  });

  it("gives text entry everything", () => {
    for (const tag of ["input", "textarea", "select"]) {
      const field = element(tag);
      expect(controlClaimsKey(field, " ")).toBe(true);
      expect(controlClaimsKey(field, "ArrowDown")).toBe(true);
    }
  });
});
