// Completion ranking for the ts-worker: a general boost every request gets,
// plus a contextual-type partition when the cursor sits somewhere with a
// usable expected type (a call/decorator argument, an assignment, a return).
//
// The partition RANKS, it does not filter — entries whose type is assignable
// to the contextual type lead, the rest follow in a separate dimmed section,
// so a half-typed expression never loses its escape hatches.
import ts from "typescript";
import type { TsCompletionEntry, TsCompletionSection } from "./ts-protocol";

// TS's own CompletionEntry.sortText scale (its internal Completions.SortText):
// values below GlobalsOrKeywords mean "in scope at this location" (locals,
// parameters, the fence's own declarations and imports); a leading "z" marks
// a deprecated symbol. Not part of typescript.d.ts, which is why this package
// pins typescript to an exact version.
const SORT_TEXT_GLOBALS_OR_KEYWORDS = 15;
const SORT_TEXT_DEPRECATED_PREFIX = "z";

// Boost tiers, spaced wider than CodeMirror's small match penalties
// (not-full-word 100, case-fold 200) and narrower than its big ones
// (match-not-at-word-start 700, gapped match 1100): a tier decides between
// two comparable matches, and a genuine prefix match still outranks a
// mid-word one from a better tier.
export const RANK_TIER = {
  inScope: 600,
  autoImport: 200,
  ambientGlobal: 0,
  keyword: -250,
} as const;
const DEPRECATED_PENALTY = -900;

// Per-request ceiling on entries whose type gets resolved — the one
// unbounded cost in this pass. Set above the fence vocabulary a fiddle
// produces, so it acts as a guard rather than a routine truncation.
export const CONTEXTUAL_RESOLUTION_LIMIT = 400;

const CONTEXTUAL_SECTION_RANK = 1;
const REMAINDER_SECTION_RANK = 2;
const REMAINDER_SECTION_NAME = "other";
const MAX_SECTION_NAME_LENGTH = 32;
const FALLBACK_SECTION_NAME = "matching";

// A type that every value is assignable to, or that no value inhabits, says
// nothing about what belongs here — on either side of the assignability
// check. `strict` is off in the fiddle type pack, so undefined and null are
// assignable to everything too.
const UNINFORMATIVE_TYPE =
  ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never;

const TYPE_DECLARING_FLAGS =
  ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.Enum | ts.SymbolFlags.TypeAlias;

export function generalBoost(entry: TsCompletionEntry): number {
  const deprecated =
    entry.sortText.startsWith(SORT_TEXT_DEPRECATED_PREFIX) || (entry.kindModifiers ?? "").includes("deprecated");
  const tier = baseTier(entry);
  return deprecated ? tier + DEPRECATED_PENALTY : tier;
}

function baseTier(entry: TsCompletionEntry): number {
  if (entry.kind === "keyword") return RANK_TIER.keyword;
  if (entry.source) return RANK_TIER.autoImport;
  const priority = Number(entry.sortText.replace(/^\D+/, ""));
  if (Number.isFinite(priority) && priority < SORT_TEXT_GLOBALS_OR_KEYWORDS) return RANK_TIER.inScope;
  return RANK_TIER.ambientGlobal;
}

// What the fence itself can say: its own declarations and imports, plus the
// allowlisted vendor exports it can auto-import. Ambient lib globals are the
// bulk of every entry set and never the answer a Layout or number parameter
// wants, so the contextual pass never pays to resolve their types.
function isFenceVocabulary(entry: TsCompletionEntry): boolean {
  const tier = baseTier(entry);
  return tier === RANK_TIER.inScope || tier === RANK_TIER.autoImport;
}

function tokenAt(sourceFile: ts.SourceFile, pos: number): ts.Node {
  let current: ts.Node = sourceFile;
  descend: for (;;) {
    for (const child of current.getChildren(sourceFile)) {
      if (child.getFullStart() <= pos && pos <= child.getEnd()) {
        if (child.getChildCount(sourceFile) === 0) return child;
        current = child;
        continue descend;
      }
    }
    return current;
  }
}

function isUsable(type: ts.Type | undefined): type is ts.Type {
  return type !== undefined && (type.flags & UNINFORMATIVE_TYPE) === 0;
}

// The type expected where the cursor sits. Two routes: the checker's own
// contextual type when the cursor is on an expression, and — when it is on
// punctuation instead, the `(` of a call or decorator nobody has typed an
// argument into yet — the resolved signature's parameter at that argument
// index.
function contextualTypeAt(checker: ts.TypeChecker, token: ts.Node, pos: number): ts.Type | undefined {
  if (ts.isExpression(token)) {
    const direct = checker.getContextualType(token);
    if (isUsable(direct)) return direct;
  }
  return argumentParameterType(checker, token, pos);
}

function argumentParameterType(checker: ts.TypeChecker, token: ts.Node, pos: number): ts.Type | undefined {
  let node: ts.Node | undefined = token;
  while (node && !ts.isCallExpression(node) && !ts.isNewExpression(node)) node = node.parent;
  if (!node) return undefined;
  const args = node.arguments;
  if (!args) return undefined;
  const index = args.filter((argument) => argument.getEnd() < pos).length;
  const parameters = checker.getResolvedSignature(node)?.getParameters();
  const parameter = parameters?.[index];
  if (!parameter) return undefined;
  const type = checker.getTypeOfSymbolAtLocation(parameter, node);
  return isUsable(type) ? type : undefined;
}

export interface ContextualScope {
  checker: ts.TypeChecker;
  program: ts.Program;
  moduleResolutionHost: ts.ModuleResolutionHost;
  sourceFile: ts.SourceFile;
  pos: number;
}

// Vendor declaration files never change while the page is open, so their
// export tables survive across requests. The cache is keyed on the resolved
// SourceFile's identity: the language service hands back the very same object
// for an untouched file, and a different one the moment it is not — which
// makes stale symbols impossible to read back.
interface CachedModuleExports {
  file: ts.SourceFile;
  symbols: Map<string, ts.Symbol>;
}
const moduleExportCache = new Map<string, CachedModuleExports>();

// Resolves entry names to symbols: everything in lexical scope at the cursor,
// plus the exports of each module an auto-import entry names — an unimported
// Rect is not in scope, and is exactly the entry a Layout parameter wants.
class SymbolResolver {
  private inScope: Map<string, ts.Symbol> | null = null;

  constructor(
    private readonly scope: ContextualScope,
    private readonly token: ts.Node,
  ) {}

  lookup(entry: TsCompletionEntry): ts.Symbol | undefined {
    if (entry.source) return this.exportsOf(entry.source.replace(/^["']|["']$/g, "")).get(entry.name);
    return this.scopeSymbols().get(entry.name);
  }

  private scopeSymbols(): Map<string, ts.Symbol> {
    if (this.inScope) return this.inScope;
    const map = new Map<string, ts.Symbol>();
    const meaning = ts.SymbolFlags.Value | ts.SymbolFlags.Type | ts.SymbolFlags.Alias;
    for (const symbol of this.scope.checker.getSymbolsInScope(this.token, meaning)) {
      if (!map.has(symbol.name)) map.set(symbol.name, symbol);
    }
    this.inScope = map;
    return map;
  }

  private exportsOf(specifier: string): Map<string, ts.Symbol> {
    const { program, checker, sourceFile, moduleResolutionHost } = this.scope;
    const resolved = ts.resolveModuleName(
      specifier,
      sourceFile.fileName,
      program.getCompilerOptions(),
      moduleResolutionHost,
    );
    const moduleFile = resolved.resolvedModule && program.getSourceFile(resolved.resolvedModule.resolvedFileName);
    if (!moduleFile) return new Map();

    const cached = moduleExportCache.get(specifier);
    if (cached && cached.file === moduleFile) return cached.symbols;

    const symbols = new Map<string, ts.Symbol>();
    const moduleSymbol = checker.getSymbolAtLocation(moduleFile);
    if (moduleSymbol) {
      for (const exported of checker.getExportsOfModule(moduleSymbol)) symbols.set(exported.name, exported);
    }
    moduleExportCache.set(specifier, { file: moduleFile, symbols });
    return symbols;
  }
}

// A class or interface completes by NAME in a value position, so its
// instance type is what the reader is reaching for — `Rect` under a
// `Layout` parameter. Everything else answers with the type of the value
// itself, which is why a `() => number` is not a match for `number`.
function typeOfEntrySymbol(checker: ts.TypeChecker, symbol: ts.Symbol, token: ts.Node): ts.Type | undefined {
  let resolved = symbol;
  if (resolved.flags & ts.SymbolFlags.Alias) {
    try {
      resolved = checker.getAliasedSymbol(resolved);
    } catch {
      return undefined;
    }
  }
  if (resolved.flags & TYPE_DECLARING_FLAGS) return checker.getDeclaredTypeOfSymbol(resolved);
  return checker.getTypeOfSymbolAtLocation(resolved, token);
}

function identifierPrefix(sourceFile: ts.SourceFile, token: ts.Node, pos: number): string {
  if (!ts.isIdentifier(token) && token.kind !== ts.SyntaxKind.PrivateIdentifier) return "";
  const text = token.getText(sourceFile);
  const offset = pos - token.getStart(sourceFile);
  return offset > 0 && offset <= text.length ? text.slice(0, offset) : text;
}

function sectionName(checker: ts.TypeChecker, type: ts.Type): string {
  const name = checker.typeToString(type);
  return name.length <= MAX_SECTION_NAME_LENGTH ? name : FALLBACK_SECTION_NAME;
}

// Names, among the top CONTEXTUAL_RESOLUTION_LIMIT prefix candidates, whose
// type is assignable to the contextual type. Empty when there is no usable
// contextual type at all — the caller then leaves the list unsectioned.
function contextualMatches(entries: TsCompletionEntry[], scope: ContextualScope): { names: Set<string>; name: string } {
  const empty = { names: new Set<string>(), name: "" };
  const token = tokenAt(scope.sourceFile, scope.pos);
  const contextual = contextualTypeAt(scope.checker, token, scope.pos);
  if (!contextual) return empty;

  const prefix = identifierPrefix(scope.sourceFile, token, scope.pos).toLowerCase();
  const candidates = entries
    .filter((entry) => isFenceVocabulary(entry) && (!prefix || entry.name.toLowerCase().startsWith(prefix)))
    .sort((a, b) => generalBoost(b) - generalBoost(a))
    .slice(0, CONTEXTUAL_RESOLUTION_LIMIT);

  const resolver = new SymbolResolver(scope, token);
  const names = new Set<string>();
  for (const entry of candidates) {
    const symbol = resolver.lookup(entry);
    if (!symbol) continue;
    const type = typeOfEntrySymbol(scope.checker, symbol, token);
    if (isUsable(type) && scope.checker.isTypeAssignableTo(type, contextual)) names.add(entry.name);
  }
  return { names, name: sectionName(scope.checker, contextual) };
}

const REMAINDER_SECTION: TsCompletionSection = { name: REMAINDER_SECTION_NAME, rank: REMAINDER_SECTION_RANK };

// Stamps every entry with its boost, and — only when the contextual pass
// found something to lead with — a section that splits the list in two.
export function rankCompletionEntries(entries: TsCompletionEntry[], scope: ContextualScope | null): TsCompletionEntry[] {
  const contextual = scope ? contextualMatches(entries, scope) : { names: new Set<string>(), name: "" };
  const sectioned = contextual.names.size > 0;
  const matching: TsCompletionSection | undefined = sectioned
    ? { name: contextual.name, rank: CONTEXTUAL_SECTION_RANK }
    : undefined;
  return entries.map((entry) => ({
    ...entry,
    boost: generalBoost(entry),
    section: sectioned ? (contextual.names.has(entry.name) ? matching : REMAINDER_SECTION) : undefined,
  }));
}
