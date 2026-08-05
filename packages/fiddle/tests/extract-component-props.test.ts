import { describe, it, expect } from "vitest";
import {
  buildComponentPropsMap,
  extractPropsFromInterface,
  findClassParents,
  findNodeDescendants,
  findPropsInterfaces,
} from "../scripts/extract-component-props";

// Mirrors two real shapes from @canvas-commons/2d's bundled .d.ts:
// - Bezier has no BezierProps of its own, but its descendant CubicBezier
//   does (CubicBezierProps extends CurveProps directly, skipping Bezier).
// - Icon's props extend `Omit<SVGProps, 'svg'>`: it inherits everything
//   SVGProps has except the `svg` field it doesn't accept.
const FIXTURE = `
interface NodeProps {
  /**
   * The node's position.
   */
  position?: SignalValue<Vector2>;
  ref?: ReferenceReceiver<any>;
}
declare class Node implements Promisable<Node> {}

interface ShapeProps extends NodeProps {
  fill?: SignalValue<PossibleColor>;
}
declare class Shape extends Node {}

interface CurveProps extends ShapeProps {
  closed?: SignalValue<boolean>;
}
declare class Curve extends Shape {}

declare class Bezier extends Curve {}

interface CubicBezierProps extends CurveProps {
  p1?: SignalValue<Vector2>;
}
declare class CubicBezier extends Bezier {}

interface SVGProps extends ShapeProps {
  svg: SignalValue<string>;
  morpher?: PathMorpher;
}
declare class SVG extends Shape {}

interface IconProps extends Omit<SVGProps, 'svg'> {
  icon?: SignalValue<string>;
}
declare class Icon extends SVG {}

interface UnrelatedProps {
  foo?: string;
}
declare class Unrelated extends SomethingNotInTheGraph {}
`;

describe("findClassParents", () => {
  it("records every class-extends relationship, with or without a Props interface", () => {
    const parents = findClassParents(FIXTURE);
    expect(parents.get("Bezier")).toBe("Curve");
    expect(parents.get("CubicBezier")).toBe("Bezier");
    expect(parents.get("Node")).toBeNull();
  });
});

describe("findNodeDescendants", () => {
  it("reaches CubicBezier through Bezier even though Bezier has no Props interface", () => {
    const descendants = findNodeDescendants(findClassParents(FIXTURE));
    expect(descendants.has("Bezier")).toBe(true);
    expect(descendants.has("CubicBezier")).toBe(true);
  });

  it("excludes a class outside the Node hierarchy", () => {
    const descendants = findNodeDescendants(findClassParents(FIXTURE));
    expect(descendants.has("Unrelated")).toBe(false);
  });
});

describe("findPropsInterfaces", () => {
  it("has no entry for a class with no Props interface of its own", () => {
    expect(findPropsInterfaces(FIXTURE).has("Bezier")).toBe(false);
  });

  it("resolves an Omit<> extends clause to its base interface and excluded keys", () => {
    const info = findPropsInterfaces(FIXTURE).get("Icon");
    expect(info?.extendsPropsFrom).toBe("SVGProps");
    expect(info?.omit.has("svg")).toBe(true);
  });

  it("resolves a plain extends clause", () => {
    const info = findPropsInterfaces(FIXTURE).get("CubicBezier");
    expect(info?.extendsPropsFrom).toBe("CurveProps");
  });
});

describe("extractPropsFromInterface", () => {
  it("extracts prop names, types, and JSDoc descriptions", () => {
    const props = extractPropsFromInterface(FIXTURE, "NodeProps");
    const position = props.find((p) => p.name === "position");
    expect(position?.description).toBe("The node's position.");
    expect(position?.type).toBe("SignalValue<Vector2>");
    expect(props.some((p) => p.name === "ref")).toBe(true);
  });

  it("returns an empty array for an interface that doesn't exist", () => {
    expect(extractPropsFromInterface(FIXTURE, "DoesNotExist")).toEqual([]);
  });
});

describe("buildComponentPropsMap", () => {
  it("includes only components descending from Node", () => {
    const map = buildComponentPropsMap(FIXTURE);
    expect(map.Unrelated).toBeUndefined();
    expect(map.Node).toBeUndefined(); // Node itself is skipped, only its descendants are listed
  });

  it("finds CubicBezier's props by walking through a Props-less intermediate class", () => {
    const map = buildComponentPropsMap(FIXTURE);
    expect(map.CubicBezier?.map((p) => p.name).sort()).toEqual([
      "closed",
      "fill",
      "p1",
      "position",
      "ref",
    ]);
  });

  it("respects Omit<>: Icon inherits SVGProps' morpher but not its svg", () => {
    const map = buildComponentPropsMap(FIXTURE);
    const names = map.Icon?.map((p) => p.name) ?? [];
    expect(names).toContain("morpher");
    expect(names).toContain("fill");
    expect(names).not.toContain("svg");
  });

  it("merges inherited props with each subclass's own, direct props winning", () => {
    const map = buildComponentPropsMap(FIXTURE);
    const curveNames = map.Curve?.map((p) => p.name).sort();
    expect(curveNames).toEqual(["closed", "fill", "position", "ref"]);
  });

  it("every entry has PropInfo shape: name, optional description, optional type", () => {
    const map = buildComponentPropsMap(FIXTURE);
    for (const props of Object.values(map)) {
      for (const prop of props) {
        expect(typeof prop.name).toBe("string");
        if (prop.description !== undefined) expect(typeof prop.description).toBe("string");
        if (prop.type !== undefined) expect(typeof prop.type).toBe("string");
      }
    }
  });
});
