import type { Code } from "mdast";

export interface MdxJsxAttribute {
  type: "mdxJsxAttribute";
  name: string;
  value: string | null;
}

export interface MdxJsxTextNode {
  type: "text";
  value: string;
}

/** Raw markup a control carries — the site's injected icon. */
export interface MdxJsxHtmlNode {
  type: "html";
  value: string;
}

export interface MdxJsxFlowElement {
  type: "mdxJsxFlowElement";
  name: string;
  attributes: MdxJsxAttribute[];
  // A raw mdast `code` node is a legal child: it's how a fiddle figure hands
  // its static view off to code-shell, which runs later in the same remark
  // pipeline and replaces it in place.
  children: Array<MdxJsxFlowElement | MdxJsxTextNode | MdxJsxHtmlNode | Code>;
}
