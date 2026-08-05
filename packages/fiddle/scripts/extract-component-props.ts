// Scans @canvas-commons/2d's single bundled .d.ts for component classes and
// their Props interfaces. This package ships one hashed `lib/index-*.d.ts`
// (declared types keep their original class/interface names even though the
// runtime bundle mangles its own local bindings) rather than a
// `lib/components/` directory, so `lib/index.d.ts`'s re-export is what
// locates the file to scan.
//
// Regex-based on purpose, not a TS type-checker: fast, dependency-free, and
// accurate for the class/interface shapes canvas-commons actually uses.
// Anything that needs real type resolution (generics, mapped types,
// cross-file merges) is future work if it turns out to matter.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export interface PropInfo {
  name: string;
  description?: string;
  type?: string;
}

interface PropsInterfaceInfo {
  propsInterface: string;
  // The interface this one's props are inherited from, per its own
  // `extends` clause — independent of the owning class's hierarchy. An
  // `Omit<X, 'a' | 'b'>` clause both names X as the source and excludes 'a'
  // and 'b' from what's inherited through it (e.g. IconProps extends
  // `Omit<SVGProps, 'svg'>`: Icon inherits everything SVGProps has except
  // the `svg` field it doesn't accept).
  extendsPropsFrom: string | null;
  omit: Set<string>;
}

function resolveBundledDts(): string {
  const packageJsonPath = require.resolve("@canvas-commons/2d/package.json");
  const packageDir = dirname(packageJsonPath);
  const indexDts = readFileSync(join(packageDir, "lib", "index.d.ts"), "utf-8");
  const match = indexDts.match(/from ["']\.\/(.+?)\.js["']/);
  if (!match) {
    throw new Error("[extract-component-props] Could not find the bundled .d.ts referenced by lib/index.d.ts");
  }
  return join(packageDir, "lib", `${match[1]}.d.ts`);
}

/** Every `class X extends Y` relationship (Props interface or not — an
 * intermediate class without its own Props, like Bezier, still needs to be
 * in this graph for its Props-bearing descendants, like CubicBezier, to be
 * found as Node descendants). */
export function findClassParents(content: string): Map<string, string | null> {
  const parents = new Map<string, string | null>();
  const classExtendsRegex = /(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+(\w+)\s+extends\s+(\w+)/g;
  let match: RegExpExecArray | null;
  while ((match = classExtendsRegex.exec(content)) !== null) {
    const [, className, extendsFrom] = match;
    if (className && extendsFrom) parents.set(className, extendsFrom);
  }
  // Node is the root of the hierarchy: it implements rather than extends.
  if (/(?:export\s+)?(?:declare\s+)?class\s+Node\s+implements/.test(content)) {
    parents.set("Node", null);
  }
  return parents;
}

export function findNodeDescendants(parents: Map<string, string | null>): Set<string> {
  const children = new Map<string, string[]>();
  for (const [name, parent] of parents) {
    if (parent && parents.has(parent)) {
      const list = children.get(parent) ?? [];
      list.push(name);
      children.set(parent, list);
    }
  }
  const descendants = new Set<string>();
  const queue = ["Node"];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || descendants.has(current)) continue;
    descendants.add(current);
    queue.push(...(children.get(current) ?? []));
  }
  return descendants;
}

/** Parses a Props interface's own `extends` clause: `extends ShapeProps` or
 * `extends Omit<SVGProps, 'svg' | 'morpher'>`. */
function parsePropsExtends(declarationText: string): { target: string | null; omit: Set<string> } {
  const omitMatch = /extends\s+Omit<\s*(\w+)\s*,\s*([^>]+)>/.exec(declarationText);
  if (omitMatch?.[1] && omitMatch[2]) {
    const keys = omitMatch[2].match(/'[^']*'|"[^"]*"/g) ?? [];
    return { target: omitMatch[1], omit: new Set(keys.map((k) => k.slice(1, -1))) };
  }
  const plainMatch = /extends\s+(\w+)/.exec(declarationText);
  return { target: plainMatch?.[1] ?? null, omit: new Set() };
}

/** Every `interface XProps [extends ...]` declaration, keyed by its owning
 * class name (`X`), independent of whether `X` is itself a Node
 * descendant — that's decided separately once this and the class graph are
 * both available. */
export function findPropsInterfaces(content: string): Map<string, PropsInterfaceInfo> {
  const result = new Map<string, PropsInterfaceInfo>();
  const declRegex = /(?:export\s+)?interface\s+(\w+)Props([^{]*)\{/g;
  let match: RegExpExecArray | null;
  while ((match = declRegex.exec(content)) !== null) {
    const [, ownerClass, extendsClause] = match;
    if (!ownerClass) continue;
    const { target, omit } = parsePropsExtends(extendsClause ?? "");
    result.set(ownerClass, { propsInterface: `${ownerClass}Props`, extendsPropsFrom: target, omit });
  }
  return result;
}

/** Extracts `name?: Type;` fields (with a preceding JSDoc, if any) from one interface body. */
export function extractPropsFromInterface(content: string, interfaceName: string): PropInfo[] {
  const props: PropInfo[] = [];
  const interfaceStart = content.indexOf(`interface ${interfaceName}`);
  if (interfaceStart === -1) return props;

  const openBraceIndex = content.indexOf("{", interfaceStart);
  if (openBraceIndex === -1) return props;

  let braceCount = 1;
  let closeBraceIndex = openBraceIndex + 1;
  while (closeBraceIndex < content.length && braceCount > 0) {
    if (content[closeBraceIndex] === "{") braceCount++;
    else if (content[closeBraceIndex] === "}") braceCount--;
    closeBraceIndex++;
  }
  const body = content.slice(openBraceIndex + 1, closeBraceIndex - 1);

  const propPattern = /(\/\*\*[\s\S]*?\*\/)?\s*(\w+)\??:\s*([^;]+);/g;
  let propMatch: RegExpExecArray | null;
  while ((propMatch = propPattern.exec(body)) !== null) {
    const [, jsDoc, propName, propType] = propMatch;
    if (!propName || !propType) continue;
    let description: string | undefined;
    if (jsDoc) {
      description = jsDoc
        .replace(/\/\*\*/, "")
        .replace(/\*\//, "")
        .split("\n")
        .map((line) => line.replace(/^\s*\*\s?/, "").trim())
        .filter((line) => line.length > 0)
        .join(" ")
        .trim();
    }
    props.push({ name: propName, description: description || undefined, type: propType.trim() });
  }
  return props;
}

/** Follows `extendsPropsFrom` — the Props interface's own inheritance, not
 * the owning class's — applying that link's Omit exclusions to what it
 * contributes. `${X}Props` is this codebase's uniform naming convention, so
 * the interface `extendsPropsFrom` names its owner just by stripping the
 * `Props` suffix; when that owner has no entry (an interface with no
 * matching component, e.g. a plain value-prop bag), its own body is read
 * directly as a inheritance leaf instead of recursing further. */
function collectAllProps(
  componentName: string,
  content: string,
  propsIndex: Map<string, PropsInterfaceInfo>,
  cache: Map<string, PropInfo[]>,
): PropInfo[] {
  const cached = cache.get(componentName);
  if (cached) return cached;

  const info = propsIndex.get(componentName);
  if (!info) return [];

  const directProps = extractPropsFromInterface(content, info.propsInterface);

  let inheritedProps: PropInfo[] = [];
  if (info.extendsPropsFrom) {
    const parentOwner = info.extendsPropsFrom.replace(/Props$/, "");
    inheritedProps = propsIndex.has(parentOwner)
      ? collectAllProps(parentOwner, content, propsIndex, cache)
      : extractPropsFromInterface(content, info.extendsPropsFrom);
  }

  const propMap = new Map<string, PropInfo>();
  for (const prop of inheritedProps) {
    if (!info.omit.has(prop.name)) propMap.set(prop.name, prop);
  }
  for (const prop of directProps) propMap.set(prop.name, prop);

  const all = [...propMap.values()];
  cache.set(componentName, all);
  return all;
}

export function buildComponentPropsMap(content: string): Record<string, PropInfo[]> {
  const classParents = findClassParents(content);
  const nodeDescendants = findNodeDescendants(classParents);
  const propsIndex = findPropsInterfaces(content);
  const cache = new Map<string, PropInfo[]>();
  const result: Record<string, PropInfo[]> = {};

  for (const componentName of nodeDescendants) {
    if (componentName === "Node" || !propsIndex.has(componentName)) continue;
    const props = collectAllProps(componentName, content, propsIndex, cache);
    if (props.length > 0) result[componentName] = props;
  }
  return result;
}

function main(): void {
  const dtsPath = resolveBundledDts();
  const content = readFileSync(dtsPath, "utf-8");
  const componentPropsMap = buildComponentPropsMap(content);

  const output = `// This file is auto-generated by scripts/extract-component-props.ts
// against the installed @canvas-commons/2d — run \`bun run generate-props\` to
// regenerate after upgrading it. Do not edit manually.

export interface PropInfo {
  name: string;
  description?: string;
  type?: string;
}

export const componentProps: Record<string, PropInfo[]> = ${JSON.stringify(componentPropsMap, null, 2)};
`;

  const outputPath = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "src", "generated-component-props.ts");
  writeFileSync(outputPath, output, "utf-8");
  console.log(
    `[extract-component-props] Wrote ${Object.keys(componentPropsMap).length} components to ${outputPath}`,
  );
}

if (import.meta.main) {
  main();
}
