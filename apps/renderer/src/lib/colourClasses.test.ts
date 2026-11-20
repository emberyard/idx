import { COLOR_ROLES, text } from '@idx/tokens';
import { describe, expect, it } from 'vitest';

// IDX-588: `--color-*: initial` leaves only the token roles as colours, so a Tailwind colour class naming anything else
// (`text-destructive`) generates no CSS and paints nothing, silently. Every colour class in the renderer must map to a token.
const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const COLOUR_PREFIXES = ['bg', 'text', 'border', 'ring', 'outline', 'fill', 'stroke', 'decoration', 'divide', 'caret', 'accent', 'from', 'via', 'to', 'placeholder'];
const KEYWORDS = new Set(['transparent', 'current', 'inherit']);
/** Names after a colour prefix that are not colours: sizes, alignment, widths, styles, gradients, wrapping. */
const NOT_COLOUR = [
  /^(?:xs|sm|md|lg|xl|[2-9]xl|2xs|3xs)$/, /^(?:left|right|center|start|end|justify|wrap|nowrap|balance|pretty|ellipsis|clip)$/,
  /^(?:t|r|b|l|x|y|s|e)(?:-[\w.]+)?$/, /^(?:solid|dashed|dotted|double|none|hidden|collapse|separate)$/, /^(?:inset|offset)(?:-[\w.]+)?$/,
  /^\d+(?:\.\d+)?$/, /^\[.*\]$/, /^\(.*\)$/, /^(?:linear|radial|conic)(?:-.*)?$/, /^(?:auto|fixed|local|scroll|cover|contain|repeat|no-repeat|clip|origin)(?:-.*)?$/,
  /^(?:underline|overline|line-through|no-underline|uppercase|lowercase|capitalize|normal-case|truncate|break-.*|wrap-.*)$/, /^spacing-.*$/, /^(?:code|well|prose|body|heading|display)-[\w-]+$/, /^link$/,
];

const COLOUR_RE = new RegExp(`^(${COLOUR_PREFIXES.join('|')})-([a-z0-9-]+?)(?:/(?:\\d+|\\[[^\\]]+\\]))?$`);
const sizeNames = new Set(Object.keys(text));

/** Colour classes whose name is no token, from every class-looking token in the string literals of `src`. */
export function unmappedColourClasses(src: string): string[] {
  const out: string[] = [];
  for (const m0 of src.matchAll(/(['"`])((?:(?!\1)[^\n\\]|\\.)*)\1/g)) {
    const str = m0[2];
    // A `data-*` attribute value is a name for tests and the kit, never a class list (`data-kit="text-link"`).
    if (/\bdata-[\w-]+=\{?$/.test(src.slice(0, m0.index))) continue;
    if (/[.,;:] /.test(str!)) continue; // prose, not a class list
    for (const raw of str!.split(/\s+/)) {
      const cls = raw.replace(/^(?:(?:[^\s:[\]]+|\[[^\]]*\]):)+/, '').replace(/^[!-]/, '');
      const m = COLOUR_RE.exec(cls);
      if (!m) continue;
      const name = m[2]!;
      if ((COLOR_ROLES as readonly string[]).includes(name) || KEYWORDS.has(name) || sizeNames.has(name) || NOT_COLOUR.some((re) => re.test(name))) continue;
      out.push(raw);
    }
  }
  return out;
}

describe('colour classes map to a token', () => {
  it('scans the renderer', () => {
    expect(Object.keys(files).length).toBeGreaterThan(100);
  });
  it('catches a class that names no token, with any variant, opacity or prefix', () => {
    for (const cls of ['text-destructive', 'hover:bg-danger-bg/20', 'dark:border-nope', 'focus-visible:ring-primary-strong', '[&_svg]:text-brand', 'bg-error-bg']) {
      expect(unmappedColourClasses(`<p className="p-2 ${cls}">`), cls).toEqual([cls]);
    }
  });
  it('does not read a data attribute value as a class', () => {
    expect(unmappedColourClasses('<button data-kit="text-link" data-tone={\'text-nope\'} className="p-2">')).toEqual([]);
    expect(unmappedColourClasses('<button className="text-nope">')).toEqual(['text-nope']);
  });
  it('accepts real tokens, sizes, widths and keywords', () => {
    const ok = 'text-error-foreground/70 bg-diff-del-surface border-l-3 border-field-border text-sm text-2xs text-center ring-2 ring-ring hover:bg-transparent fill-current decoration-muted-foreground/50 to-background';
    expect(unmappedColourClasses(`<p className="${ok}">`)).toEqual([]);
  });
  for (const [path, src] of Object.entries(files)) {
    it(`${path} uses only colour classes with a token`, () => {
      expect(unmappedColourClasses(src), path).toEqual([]);
    });
  }
});
