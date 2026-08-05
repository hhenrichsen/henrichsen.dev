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
