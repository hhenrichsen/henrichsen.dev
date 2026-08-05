// Given the cursor sits in a JSX opening tag's attribute-*name* position
// specifically — not inside an attribute's value expression — look up the
// tag name's props from the generated component-props table and offer the
// ones not already used on this element.
import type { CompletionContext, Completion, CompletionResult } from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { componentProps } from "./generated-component-props";

function tagNameOf(tagNode: SyntaxNode, state: EditorState): string | null {
  for (let child = tagNode.firstChild; child; child = child.nextSibling) {
    if (child.name === "JSXIdentifier" || child.name === "Identifier") {
      return state.doc.sliceString(child.from, child.to);
    }
  }
  return null;
}

/**
 * Finds the opening tag that owns an attribute-name position at `node`, or
 * null if `node` isn't one. Two shapes qualify: mid-typing a name
 * (`node` is a bare identifier whose direct parent is `JSXAttribute`, i.e.
 * nothing has been typed after it yet — `Equals`/`JSXEscape` would appear
 * once `=` is typed), or the cursor sitting right in the tag with nothing
 * typed at all (`node` resolves to the tag itself, for an explicit trigger
 * on whitespace). An attribute *value* position (`fill={cre`) resolves
 * inside a `JSXEscape`/`String`, neither of which matches either shape.
 */
function attributeNameTag(node: SyntaxNode): SyntaxNode | null {
  const parent = node.parent;
  // SyntaxNode objects aren't reference-stable across separate tree
  // traversals — comparing by position, not `===`, is what actually tells
  // "is this the attribute's name token" apart from its value.
  if (parent?.name === "JSXAttribute" && parent.firstChild?.from === node.from) {
    let tag: SyntaxNode | null = parent.parent;
    while (tag && tag.name !== "JSXOpenTag" && tag.name !== "JSXSelfClosingTag") {
      tag = tag.parent;
    }
    return tag;
  }
  if (node.name === "JSXOpenTag" || node.name === "JSXSelfClosingTag") {
    return node;
  }
  return null;
}

export function jsxAttributeCompletion(context: CompletionContext): CompletionResult | null {
  const nodeBefore = syntaxTree(context.state).resolveInner(context.pos, -1);
  const tagNode = attributeNameTag(nodeBefore);
  if (!tagNode) return null;

  const componentName = tagNameOf(tagNode, context.state);
  if (!componentName) return null;

  const props = componentProps[componentName];
  if (!props) return null;

  const word = context.matchBefore(/\w*/);
  if (!word) return null;
  if (word.from === word.to && !context.explicit) return null;

  const usedAttributes = new Set<string>();
  for (const attr of tagNode.getChildren("JSXAttribute")) {
    // The attribute currently being typed (the one the cursor is inside)
    // isn't "already used" — it's the completion target.
    if (attr.from <= context.pos && context.pos <= attr.to) continue;
    const attrName = attr.getChild("JSXIdentifier");
    if (attrName) {
      usedAttributes.add(context.state.doc.sliceString(attrName.from, attrName.to));
    }
  }

  const options: Completion[] = props
    .filter((prop) => !usedAttributes.has(prop.name))
    .map((prop) => ({
      label: prop.name,
      type: "property",
      detail: prop.description,
      info: prop.type,
    }));

  return { from: word.from, options };
}
