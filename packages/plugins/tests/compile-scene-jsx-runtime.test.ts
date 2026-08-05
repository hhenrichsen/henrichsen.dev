import { describe, it, expect } from "vitest";
import { compileScene } from "../src/vite-motion-canvas";
import { createMotionCanvasRegistry } from "../src/registry";
import { makeBlock } from "./helpers";

describe("compileScene JSX runtime import", () => {
  it("emits an import from @canvas-commons/2d/jsx-runtime for a JSX scene", async () => {
    const registry = createMotionCanvasRegistry();
    const block = makeBlock({
      hash: "jsx-regression",
      code: `
        import { makeScene2D, Rect } from "@canvas-commons/2d";

        export default makeScene2D(function* (view) {
          view.add(<Rect width={100} height={100} />);
          yield;
        });
      `,
    });

    const { code } = await compileScene(block, process.cwd(), registry);

    expect(code).toContain("@canvas-commons/2d/jsx-runtime");
  });
});
