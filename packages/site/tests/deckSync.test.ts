import { describe, it, expect } from "vitest";
import { accepts, stepForChild } from "../src/slides/deck";
import type { DeckStep } from "../src/slides/deck";

interface Peer {
  revision: number;
  link: { id: string };
  slide: string;
}

function peer(id: string, revision = 1, slide = "start"): Peer {
  return { revision, link: { id }, slide };
}

interface StateMessage {
  from: string;
  revision: number;
  slide: string;
}

function move(window: Peer, slide: string): StateMessage {
  window.slide = slide;
  window.revision += 1;
  return { from: window.link.id, revision: window.revision, slide };
}

function deliver(window: Peer, message: StateMessage): void {
  if (!accepts(window, message)) return;
  window.revision = Math.max(window.revision, message.revision);
  window.slide = message.slide;
}

describe("deck peer convergence", () => {
  // Both windows move before either hears the other, so each holds a state the
  // other never saw. Without an ordering they simply swap and stay swapped.
  it("lands both windows on one slide when they move at the same moment", () => {
    for (const [first, second] of [
      ["aaa", "zzz"],
      ["zzz", "aaa"],
    ]) {
      const one = peer(first!);
      const two = peer(second!);

      const fromOne = move(one, "slide-one");
      const fromTwo = move(two, "slide-two");

      deliver(one, fromTwo);
      deliver(two, fromOne);

      expect(one.slide).toBe(two.slide);
      expect(one.revision).toBe(two.revision);
    }
  });

  it("stays converged when the race repeats", () => {
    const one = peer("aaa");
    const two = peer("zzz");

    for (let round = 0; round < 5; round++) {
      const fromOne = move(one, `one-${round}`);
      const fromTwo = move(two, `two-${round}`);
      deliver(one, fromTwo);
      deliver(two, fromOne);
      expect(one.slide).toBe(two.slide);
    }
  });

  it("ignores a message older than what the window already holds", () => {
    const window = peer("aaa", 5, "current");
    deliver(window, { from: "zzz", revision: 4, slide: "stale" });
    expect(window.slide).toBe("current");
  });

  it("lets a window that has not moved take whatever it is told", () => {
    const joining = peer("zzz", 0, "hash-landing");
    deliver(joining, { from: "aaa", revision: 1, slide: "where-the-talk-is" });
    expect(joining.slide).toBe("where-the-talk-is");
  });
});

describe("stepForChild", () => {
  const tour = { nodeName: "DIV" } as unknown as HTMLElement;
  const scene = { nodeName: "FIGURE" } as unknown as HTMLElement;
  const fragment = { nodeName: "P" } as unknown as HTMLElement;

  const steps: DeckStep[] = [
    { kind: "fragment", el: fragment },
    { kind: "tour", el: tour, view: 2 },
    { kind: "tour", el: tour, view: 3 },
    { kind: "animation", el: scene, wait: 1 },
    { kind: "animation", el: scene, wait: 2 },
  ];

  it("finds the step at which a tour reaches a view", () => {
    expect(stepForChild(steps, tour, 2)).toBe(2);
    expect(stepForChild(steps, tour, 3)).toBe(3);
  });

  it("finds the step at which a scene reaches a wait", () => {
    expect(stepForChild(steps, scene, 1)).toBe(4);
    expect(stepForChild(steps, scene, 2)).toBe(5);
  });

  it("maps a child's opening state to the step before its own first one", () => {
    expect(stepForChild(steps, tour, 1)).toBe(1);
    expect(stepForChild(steps, scene, 0)).toBe(3);
  });

  it("has no step for a child the slide does not step", () => {
    expect(stepForChild(steps, fragment, 1)).toBeNull();
    expect(stepForChild([], tour, 2)).toBeNull();
  });
});
