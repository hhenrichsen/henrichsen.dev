/**
 * Plain hast `element`s carry `properties`; MDX JSX nodes
 * (`mdxJsxFlowElement`/`mdxJsxTextElement`) carry `attributes` instead.
 */
export interface ClassListNode {
  type: string;
  properties?: Record<string, unknown>;
  attributes?: Array<{ type?: string; name?: string; value?: unknown }>;
}

/**
 * Every class on `node`. A hast `className` string is split on whitespace
 * so a multi-class string can't slip past a single-class exclusion check.
 */
export function classListOf(node: ClassListNode): string[] {
  if (node.type === "element") {
    const className = node.properties?.className;
    if (Array.isArray(className)) return className.map(String);
    if (typeof className === "string") return className.split(/\s+/).filter(Boolean);
    return [];
  }
  if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
    const attr = node.attributes?.find((a) => a.name === "class" || a.name === "className");
    if (typeof attr?.value === "string") return attr.value.split(/\s+/).filter(Boolean);
  }
  return [];
}
