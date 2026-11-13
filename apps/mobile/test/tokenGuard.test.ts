import { describe, expect, it } from '@jest/globals';

// IDX-1193: the native twin of the renderer's token guard. A colour, a radius, a space, a type size or a weight in
// apps/mobile/src is a token (theme.ts, or @idx/tokens). A new literal fails this file. Zero is a reset (no paint, no
// inset), not a size. theme.ts is the one place rgba() and the word "transparent" are built. Pictures of pull-request
// numbers in copy are not colours.
declare const require: (id: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare const __dirname: string;
const { readFileSync, readdirSync, statSync } = require('node:fs') as {
  readFileSync(p: string, enc: 'utf8'): string;
  readdirSync(p: string): string[];
  statSync(p: string): { isDirectory(): boolean };
};
const { join } = require('node:path') as { join(...p: string[]): string };

const SRC = join(__dirname, '../src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

/** Comments are not paint. Strings stay, so a colour inside quotes is still found. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const SIZE_PROPS = [
  'fontSize', 'lineHeight', 'borderRadius', 'letterSpacing', 'gap',
  'padding', 'paddingHorizontal', 'paddingVertical', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight',
  'margin', 'marginHorizontal', 'marginVertical', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight',
  'borderWidth', 'borderTopWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRightWidth',
  'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight',
  'top', 'left', 'right', 'bottom',
].join('|');

/**
 * A positive number written straight into a style. Zero is a reset and is allowed. A percentage string
 * (`'100%'`) is not a point size. A quoted weight (`'400'`) is still a literal.
 */
const RAW_SIZE = new RegExp(
  `(?:(?:^|[^\\w])(?:${SIZE_PROPS})\\s*:\\s*(?!0(?:\\.0*)?(?![.\\d]))\\d+(?:\\.\\d+)?|fontWeight\\s*:\\s*['"]?\\d{3})`,
);

const RULES: ReadonlyArray<readonly [string, RegExp, (rel: string) => boolean]> = [
  ['hex colour', /['"]#[0-9a-fA-F]{3,8}['"]/, () => true],
  ['colour function', /\b(?:rgba?|hsla?|oklch|oklab)\(/, (rel) => rel !== 'theme.ts'],
  ['named colour', /['"](?:transparent|white|black)['"]/, (rel) => rel !== 'theme.ts'],
  ['raw size', RAW_SIZE, () => true],
  ['raw icon size', /\bsize=\{\s*\d+/, () => true],
  ['raw kit size table', /_SIZES\s*=\s*\{[^}]*:\s*\d+/, () => true],
];

function hits(src: string, rel: string): string[] {
  const code = stripComments(src);
  return RULES.filter(([name, re, applies]) => applies(rel) && re.test(code)).map(([name]) => name);
}

const files = Object.fromEntries(sourceFiles(SRC).map((p) => [p.slice(SRC.length + 1), readFileSync(p, 'utf8')])) as Record<string, string>;

describe('native token guard', () => {
  it('reads the kit and the screens', () => {
    const paths = Object.keys(files);
    expect(paths.some((p) => p.startsWith('kit/'))).toBe(true);
    expect(paths.some((p) => p.startsWith('screens/'))).toBe(true);
    expect(paths).toContain('theme.ts');
    for (const [path, src] of Object.entries(files)) {
      if (src.length === 0) throw new Error(`${path} is empty`);
      expect(src.length).toBeGreaterThan(0);
    }
  });

  it('catches a literal colour and a literal size in a scratch file, and ignores a zero reset', () => {
    const scratch = `export function X() {\n  return <View style={{ backgroundColor: '#ff0000', width: 12, padding: 0, borderRadius: 0, fontWeight: '700' }} />;\n}\nconst y = { color: 'white', fontSize: 13 };\n`;
    expect(hits(scratch, 'scratch.tsx').sort()).toEqual(['hex colour', 'named colour', 'raw size']);
    const clean = `style={{ color: c.foreground, backgroundColor: CLEAR, minHeight: HIT, padding: 0, width: ICON.md, maxWidth: '100%', fontWeight: REGULAR.fontWeight }}`;
    expect(hits(clean, 'scratch.tsx')).toEqual([]);
    const comment = `/** PR #894 is a pull request number, not a colour. */\nconst n = 894;\n`;
    expect(hits(comment, 'scratch.tsx')).toEqual([]);
  });

  it('theme.ts may build rgba() and the clear colour, and nothing else', () => {
    const found = hits(files['theme.ts'] ?? '', 'theme.ts');
    expect(found).toEqual([]);
    expect(files['theme.ts']).toContain('rgba(');
    expect(files['theme.ts']).toContain("'transparent'");
  });

  for (const [rel, src] of Object.entries(files)) {
    const found = hits(src, rel);
    it(`${rel} uses tokens only${found.length ? ` (${found.join(', ')})` : ''}`, () => {
      expect(found).toEqual([]);
    });
  }
});
