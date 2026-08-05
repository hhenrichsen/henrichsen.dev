import { describe, it, expect } from "vitest";
import { compileFiddle } from "../src/compiler";

const DECORATOR_SCENE_SOURCE = `
import { initial, signal } from "@motion-canvas/2d";
import { Circle } from "@motion-canvas/2d";
import { SignalValue, SimpleSignal } from "@motion-canvas/core";

export class Blob extends Circle {
  @initial(0)
  @signal()
  public declare readonly progress: SimpleSignal<number, this>;

  radius = 100;

  render() {
    return <Blob progress={this.progress()} />;
  }
}
`;

describe("compileFiddle — decorator scene", () => {
  it("compiles with zero error diagnostics", () => {
    const { diagnostics } = compileFiddle(DECORATOR_SCENE_SOURCE);
    const errors = diagnostics.filter((d) => d.severity === "error");
    expect(errors).toEqual([]);
  });

  it("strips decorators and declare fields from the output", () => {
    const { code } = compileFiddle(DECORATOR_SCENE_SOURCE);
    expect(code).not.toMatch(/^\s*@\w+/m);
    expect(code).not.toMatch(/\bdeclare\b/);
  });

  it("imports the canvas-commons jsx-runtime for JSX output", () => {
    const { code } = compileFiddle(DECORATOR_SCENE_SOURCE);
    expect(code).toContain("@canvas-commons/2d/jsx-runtime");
  });
});

describe("compileFiddle — plugin order regression guard", () => {
  it("compiles a legacy decorator on a `declare` class field without throwing", () => {
    // This exact shape (a decorator directly on a `declare` field) is the
    // canvas-commons component idiom. It throws if typescript ever moves
    // after the class-feature plugins, because those plugins refuse to
    // transform a still-present `declare` field.
    const source = `
      import { signal } from "@motion-canvas/2d";
      class Widget {
        @signal()
        public declare readonly value: number;
      }
      export default Widget;
    `;
    expect(() => compileFiddle(source)).not.toThrow();
    const { diagnostics } = compileFiddle(source);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});
