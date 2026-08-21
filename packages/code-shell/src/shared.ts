import { codeToHtml, bundledLanguages, type BundledLanguage } from 'shiki';
import { codeShellShiki } from './theme';

const PRE_OPEN = /^<pre\b[^>]*>/;
const CODE_OPEN = /^<code\b[^>]*>/;
const SUPPORTED_LANGS = new Set<string>(Object.keys(bundledLanguages));

/** Escapes `& < > " '` for safe interpolation into HTML text and attributes. */
export function escapeHtml(input: string): string {
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Empties quoted values so scans never match inside them — a title like
 * "demo {7}" or "fiddle notes" must not read as a highlight or a reserved fence.
 */
export function maskQuoted(raw: string): string {
    return raw.replace(/"[^"]*"/g, '""');
}

/** Extracts a `key="value"` string from fence metadata. */
export function parseString(raw: string, key: string): string | undefined {
    const match = raw.match(new RegExp(`\\b${key}\\s*=\\s*"([^"]+)"`));
    return match ? match[1] : undefined;
}

/**
 * Upper bound on any line number a `{…}` fence range can name. Authored meta is
 * untrusted input: `{1-999999999}` would otherwise spin the expansion loop and
 * allocate a set with a billion entries.
 */
export const MAX_META_LINE = 10000;

/** Expands a `{…}` range spec (`1,3-5`) into line numbers, dropping anything past `max`. */
export function parseBraceRanges(spec: string, max: number = MAX_META_LINE): Set<number> {
    const out = new Set<number>();
    const inBounds = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= max;
    for (const part of spec.split(',')) {
        const segment = part.trim();
        const range = segment.match(/^(\d+)-(\d+)$/);
        if (range) {
            const start = Number(range[1]);
            const end = Number(range[2]);
            if (!inBounds(start) || !inBounds(end)) continue;
            for (let i = start; i <= end; i++) out.add(i);
        } else if (/^\d+$/.test(segment)) {
            const n = Number(segment);
            if (inBounds(n)) out.add(n);
        }
    }
    return out;
}

// Splits fence metadata into `key=value` pairs and bare flags. Quoted
// values are consumed whole before anything else is scanned, so a word
// inside one (`title="a fiddle demo"`) can never surface as a flag.
const META_TOKEN = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))|(\S+)/g;

export function tokenizeMeta(raw: string | null | undefined): MetaTokens {
    const values = new Map<string, string>();
    const flags: string[] = [];
    if (!raw) return { values, flags };

    META_TOKEN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = META_TOKEN.exec(raw))) {
        const [, key, doubleQuoted, singleQuoted, unquoted, bare] = match;
        const value = doubleQuoted ?? singleQuoted ?? unquoted;
        if (key !== undefined && value !== undefined) {
            if (!values.has(key)) values.set(key, value);
        } else if (bare !== undefined) {
            flags.push(bare);
        }
    }
    return { values, flags };
}

/** Removes a bare flag token from fence metadata, leaving quoted values (and any flag spelled inside one) untouched. */
export function stripMetaFlag(raw: string | null | undefined, flag: string): string | null {
    if (!raw) return null;

    META_TOKEN.lastIndex = 0;
    let out = '';
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = META_TOKEN.exec(raw))) {
        if (match[5] !== flag) continue;
        out += raw.slice(last, match.index);
        last = match.index + match[0].length;
    }
    out += raw.slice(last);

    const stripped = out.trim();
    return stripped.length > 0 ? stripped : null;
}

export interface MetaTokens {
    values: Map<string, string>;
    flags: string[];
}

/** Maps a fence language to a Shiki bundled language, falling back to plain text. */
export function resolveLang(lang: string | null | undefined): BundledLanguage | 'text' {
    if (!lang) return 'text';
    const normalized = lang.toLowerCase();
    if (SUPPORTED_LANGS.has(normalized)) return normalized as BundledLanguage;
    return 'text';
}

/** Strips Shiki's outer `<pre>`/`<code>` wrappers, leaving the per-line spans. */
export function stripWrappers(html: string): string {
    let inner = html;
    const preMatch = inner.match(PRE_OPEN);
    if (preMatch) inner = inner.slice(preMatch[0].length);
    if (inner.endsWith('</pre>')) inner = inner.slice(0, -'</pre>'.length);
    const codeMatch = inner.match(CODE_OPEN);
    if (codeMatch) inner = inner.slice(codeMatch[0].length);
    if (inner.endsWith('</code>')) inner = inner.slice(0, -'</code>'.length);
    return inner;
}

/** Splits a Shiki body into its per-line `<span class="line">` strings, one per source line. */
export function extractLineSpans(inner: string): string[] {
    const spans: string[] = [];
    for (const part of inner.split(/(?=<span class="line")/)) {
        if (!part.startsWith('<span class="line"')) continue;
        spans.push(part.replace(/\s+$/, ''));
    }
    return spans;
}

/**
 * Runs a code value through Shiki with the shared code-shell theme and returns
 * the inner per-line spans, stripped of Shiki's outer `<pre>`/`<code>` wrappers.
 */
export async function highlightToLines(
    value: string,
    lang: string | null | undefined,
): Promise<string> {
    const cleaned = value.replace(/^(?:[ \t]*\n)+/, '');
    const html = await codeToHtml(cleaned, { lang: resolveLang(lang), theme: codeShellShiki });
    return stripWrappers(html);
}
