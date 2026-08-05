import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { CompletionContext } from "@codemirror/autocomplete";
import { jsxAttributeCompletion } from "../src/jsx-autocomplete";

function stateFor(doc: string): EditorState {
  return EditorState.create({
    doc,
    extensions: [javascript({ jsx: true, typescript: true })],
  });
}

describe("jsxAttributeCompletion", () => {
  it("offers a known component's props when the cursor is in its attribute list", () => {
    const doc = "<Circle fi";
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    const result = jsxAttributeCompletion(context);
    expect(result).not.toBeNull();
    expect(result!.options.some((o) => o.label === "fill")).toBe(true);
  });

  it("excludes attributes already present on the element", () => {
    const doc = '<Circle fill={"red"} si';
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    const result = jsxAttributeCompletion(context);
    expect(result).not.toBeNull();
    expect(result!.options.some((o) => o.label === "fill")).toBe(false);
  });

  it("returns null for a component with no generated props (e.g. a user-defined subclass)", () => {
    const doc = "<Pulse fi";
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    expect(jsxAttributeCompletion(context)).toBeNull();
  });

  it("returns null outside of a JSX attribute position", () => {
    const doc = "const x = 1 + ";
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    expect(jsxAttributeCompletion(context)).toBeNull();
  });

  it("returns null inside an attribute's value expression, not its name", () => {
    const doc = "<Circle fill={cre";
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    expect(jsxAttributeCompletion(context)).toBeNull();
  });

  it("returns null inside an attribute's string value", () => {
    const doc = '<Circle fill={"re';
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    expect(jsxAttributeCompletion(context)).toBeNull();
  });

  it("still offers props for a second attribute name after a completed value expression", () => {
    const doc = '<Circle fill={"red"} si';
    const state = stateFor(doc);
    const context = new CompletionContext(state, doc.length, true);
    const result = jsxAttributeCompletion(context);
    expect(result).not.toBeNull();
    expect(result!.options.some((o) => o.label === "size")).toBe(true);
  });
});
