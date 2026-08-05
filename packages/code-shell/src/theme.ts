import type { ThemeRegistration } from 'shiki';

export const codeShellShiki: ThemeRegistration = {
    name: 'code-shell',
    type: 'dark',
    colors: {
        'editor.background': 'transparent',
        'editor.foreground': 'var(--text)',
    },
    tokenColors: [
        {
            scope: ['comment', 'punctuation.definition.comment', 'string.comment'],
            settings: { foreground: 'var(--subtext)', fontStyle: 'italic' },
        },
        {
            scope: ['string', 'string.quoted', 'constant.character', 'constant.other.symbol'],
            settings: { foreground: 'var(--green)' },
        },
        {
            scope: ['constant.numeric', 'constant.language', 'support.constant'],
            settings: { foreground: 'var(--peach)' },
        },
        {
            scope: [
                'keyword',
                'keyword.control',
                'keyword.operator.new',
                'storage',
                'storage.type',
                'storage.modifier',
            ],
            settings: { foreground: 'var(--red)', fontStyle: 'bold' },
        },
        {
            scope: ['entity.name.function', 'support.function', 'meta.function-call'],
            settings: { foreground: 'var(--blue)' },
        },
        {
            scope: [
                'entity.name.type',
                'entity.name.class',
                'entity.other.inherited-class',
                'support.class',
                'support.type',
            ],
            settings: { foreground: 'var(--yellow)' },
        },
        {
            scope: ['variable', 'variable.other', 'support.variable'],
            settings: { foreground: 'var(--text)' },
        },
        {
            scope: ['variable.language', 'variable.parameter'],
            settings: { foreground: 'var(--subtext)' },
        },
        {
            scope: [
                'punctuation',
                'meta.brace',
                'meta.delimiter',
                'keyword.operator',
                'punctuation.separator',
            ],
            settings: { foreground: 'var(--subtext)' },
        },
        {
            scope: ['entity.other.attribute-name', 'meta.tag.attribute'],
            settings: { foreground: 'var(--yellow)' },
        },
        {
            scope: ['entity.name.tag', 'meta.tag'],
            settings: { foreground: 'var(--blue)' },
        },
        {
            scope: ['markup.heading', 'markup.bold'],
            settings: { foreground: 'var(--red)', fontStyle: 'bold' },
        },
        {
            scope: ['markup.italic'],
            settings: { fontStyle: 'italic' },
        },
        {
            scope: ['markup.inserted'],
            settings: { foreground: 'var(--green)' },
        },
        {
            scope: ['markup.deleted'],
            settings: { foreground: 'var(--red)' },
        },
    ],
};
