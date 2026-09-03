/** Line furniture shared by every plate that folds or marks code lines. */

/**
 * Icon markup the site injects. This package ships no icons of its own, so
 * every one of these falls back to a text glyph.
 */
export interface CodeShellIcons {
    /** The disclosure caret on a fold, rotated a quarter turn when open. */
    fold: string;
}

export const CODE_SHELL_GLYPHS: CodeShellIcons = { fold: '▸' };

/** Contiguous runs in a set of line numbers, as `[start, end]` pairs. */
export function groupRuns(set: Set<number>): Array<[number, number]> {
    const nums = [...set].sort((a, b) => a - b);
    const runs: Array<[number, number]> = [];
    for (const n of nums) {
        const last = runs[runs.length - 1];
        if (last && n === last[1] + 1) last[1] = n;
        else runs.push([n, n]);
    }
    return runs;
}

/** Opening markup of a fold that starts closed and holds `count` lines. */
export function foldOpen(count: number, icons: CodeShellIcons = CODE_SHELL_GLYPHS): string {
    const label = `${count} ${count === 1 ? 'line' : 'lines'} hidden`;
    return (
        '<span class="code-fold" data-open="false">' +
        '<button class="code-fold__toggle" type="button" aria-expanded="false">' +
        `<span class="code-fold__chev" aria-hidden="true">${icons.fold}</span>` +
        `<span class="code-fold__label">${label}</span>` +
        '</button>' +
        '<span class="code-fold__wrap"><span class="code-fold__lines">'
    );
}

export const FOLD_CLOSE = '</span></span></span>';

/** Per-line markers a plate stamps onto a Shiki line span. */
export interface LineMarks {
    line: number;
    highlighted?: boolean;
    ins?: boolean;
    del?: boolean;
    faded?: boolean;
}

/** Rewrites one Shiki `<span class="line">` with `data-line` and its markers. */
export function stampLine(span: string, marks: LineMarks): string {
    return span.replace(/^<span class="line"([^>]*)>/, (_match, attrs: string) => {
        let out = '';
        if (marks.highlighted) out += ' data-highlighted="true"';
        if (marks.ins) out += ' data-ins="true"';
        if (marks.del) out += ' data-del="true"';
        if (marks.faded) out += ' data-faded="true"';
        return `<span class="line" data-line="${marks.line}"${out}${attrs}>`;
    });
}
