import { describe, expect, it } from 'vitest';

// Every renderer source the user can see: components, logic, styles and the HTML shell.
const files = {
  ...import.meta.glob(['../**/*.{ts,tsx,css}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
    query: '?raw', import: 'default', eager: true,
  }),
  ...import.meta.glob('../../index.html', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

const RULES: [string, RegExp][] = [
  ['hex colour', /#[0-9a-fA-F]{3,8}\b(?![\w-])/],
  ['colour function', /\b(?:rgba?|hsla?|oklch|oklab)\(/],
  ['arbitrary px/rem value', /\[[0-9.]+(?:px|rem|em)\]/],
  ['default palette class', /\b(?:bg|text|border|ring|fill|stroke|from|to|via)-(?:zinc|neutral|gray|slate|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b/],
  ['foreign brand name (identity rule e)', /\bT3\b|Anthropic|\bHangar\b/],
  ['gold accent (not part of the IDX palette)', /\b(?:gold|amber)-/],
  ['raw px length (use a size token)', /(?<![\w-])\d+(?:\.\d+)?px\b/],
  ['literal product name (use PRODUCT_NAME)', /\bIDX\b/],
  ['inline style size/colour', /style=\{\{[^}]*(?:px|#[0-9a-f]{3})/i],
];

describe('token guard', () => {
  it('scans components, logic, styles and index.html', () => {
    const paths = Object.keys(files);
    expect(paths.some((p) => p.endsWith('.tsx'))).toBe(true);
    expect(paths.some((p) => p.endsWith('.ts'))).toBe(true);
    expect(paths.some((p) => p.endsWith('styles.css'))).toBe(true);
    expect(paths.some((p) => p.endsWith('index.html'))).toBe(true);
  });
  for (const [path, src] of Object.entries(files)) {
    it(`${path} uses tokens only`, () => {
      for (const [name, re] of RULES) expect(re.test(src), `${name} in ${path}`).toBe(false);
    });
  }
});
