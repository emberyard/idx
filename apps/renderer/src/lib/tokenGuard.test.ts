import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Every renderer source the user can see: components, logic, styles and the HTML shell.
// CSS is read from disk: with Vitest's `css: false`, `?raw` CSS imports come back as "".
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const cssFiles = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : [];
});
const files = {
  ...import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
    query: '?raw', import: 'default', eager: true,
  }),
  ...import.meta.glob('../../index.html', { query: '?raw', import: 'default', eager: true }),
  ...Object.fromEntries(cssFiles(SRC).map((p) => [`../${relative(SRC, p)}`, readFileSync(p, 'utf8')])),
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
  ['per-theme colour override (both themes live in @idx/tokens)', /\bdark:(?:[\w-]+:)*(?:bg|text|border|ring|fill|stroke|outline|shadow|decoration|caret|accent|from|to|via|divide)-/],
  ['inline style size/colour', /style=\{\{[^}]*(?:px|#[0-9a-f]{3})/i],
];

describe('token guard', () => {
  it('scans components, logic, styles and index.html', () => {
    const paths = Object.keys(files);
    expect(paths.some((p) => p.endsWith('.tsx'))).toBe(true);
    expect(paths.some((p) => p.endsWith('.ts'))).toBe(true);
    expect(paths.some((p) => p.endsWith('styles.css'))).toBe(true);
    expect(paths.some((p) => p.endsWith('index.html'))).toBe(true);
    for (const [path, src] of Object.entries(files)) expect(src.length, `${path} read as empty`).toBeGreaterThan(0);
  });
  it('catches a literal colour in CSS (scratch copy of styles.css)', () => {
    const styles = files['../styles.css'] ?? '';
    expect(styles).toContain('@utility');
    const scratch = `${styles}\n.scratch { color: #ff0000; }\n`;
    const hits = RULES.filter(([, re]) => re.test(scratch)).map(([name]) => name);
    expect(hits).toContain('hex colour');
    expect(RULES.filter(([, re]) => re.test(styles))).toEqual([]);
  });
  it('catches per-theme overrides, including stacked variants (scratch copy of a component)', () => {
    const rule = RULES.find(([n]) => n.startsWith('per-theme'))![1];
    const src = files['../chat/FilesChangedCard.tsx'] ?? '';
    expect(rule.test(src)).toBe(false);
    for (const cls of ['dark:bg-card', 'dark:hover:bg-card', 'dark:placeholder:text-subtle-foreground', 'dark:shadow-menu', 'dark:group-hover:focus-visible:ring-ring']) {
      expect(rule.test(src.replace('transcript-card', `transcript-card ${cls}`)), cls).toBe(true);
    }
  });
  for (const [path, src] of Object.entries(files)) {
    it(`${path} uses tokens only`, () => {
      for (const [name, re] of RULES) expect(re.test(src), `${name} in ${path}`).toBe(false);
    });
  }
});
