import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { layer } from '@idx/tokens';
import { describe, expect, it } from 'vitest';

/**
 * ticket 1339: hover-revealed controls and the z-order, whole tree, no app start.
 * 1. A control that appears on hover is written ONE way: the kit reveal (ui/Reveal.tsx, the `[data-reveal*]` rules in styles.css). A hand-written
 *    reveal (`opacity-0 … group-hover:opacity-100`, `invisible group-hover:visible`, `hidden group-hover:flex`, `group-hover:hidden`, a CSS
 *    `:hover … { opacity / visibility / display }` rule, a pointer-enter handler that sets "shown" state) fails: those hid the control while the
 *    pointer crossed a gap, covered text, or ignored keyboard focus (the owner's report, 22 Nov).
 * 2. Every z-index is a step of the one scale (`layer` in packages/tokens, `layer-*` utilities): a literal `z-10`, `z-[5]`, `zIndex: 3` or a CSS
 *    `z-index: 2` fails.
 * ALLOW: the few places that match a pattern but are not a reveal or are owned elsewhere, each with its reason. It may only shrink.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(SRC, '..', '..', '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : walk(p)) : /\.(tsx?|css)$/.test(n) && !/\.test\.tsx?$/.test(n) && !/\.d\.ts$/.test(n) ? [p] : [];
});
const files = new Map(walk(SRC).map((p) => [relative(ROOT, p), readFileSync(p, 'utf8')]));
/** Comments say what the code did; they are not code. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/[^\n]*/g, (m, a: string) => a + ' '.repeat(m.length - a.length));

const VARIANT = String.raw`(?:group-(?:hover|focus-within|focus-visible|data-\[[^\]\s]+\]|has-\[[^\s]+\])(?:\/[\w-]+)?|peer-hover(?:\/[\w-]+)?|hover|focus-within|focus-visible|has-\[[^\s]+\])`;
export const RULES: Array<[string, RegExp]> = [
  ['hand-written hover reveal (Tailwind variant that shows or hides)', new RegExp(String.raw`(?<![\w:/\[-])${VARIANT}:(?:opacity-(?:0|100)|visible|invisible|hidden|flex|inline-flex|inline|grid|block|pointer-events-(?:auto|none))(?![\w-])`, 'g')],
  ['hand-written hover reveal (CSS :hover / :focus-within rule that shows or hides)', /:(?:hover|focus-within)\b[^{}]*\{[^{}]*(?:opacity:\s*[01](?:\.0+)?\s*(?:!important)?\s*[;}]|visibility:|display:)/g],
  ['hover state that shows something (a pointer-enter handler setting state to true)', /on(?:Mouse|Pointer)(?:Enter|Over)=\{\(\) => set[A-Z]\w*\(true\)\}/g],
  ['z-index literal (use a layer-* step)', /(?<![\w-])-?z-(?:\d+|\[[^\]]+\])(?![\w-])|zIndex\s*:|z-index:(?!\s*var\(--idx-layer-)/g],
];

/** file -> rule -> allowed count. */
const ALLOW: Record<string, Record<string, [number, string]>> = {
  'apps/renderer/src/sidebar/marks.tsx': { 'hand-written hover reveal (Tailwind variant that shows or hides)': [1, 'emphasis: a mark at 80% ink goes to full ink on hover; nothing appears'] },
  'apps/renderer/src/details/FilePreviews.tsx': {
    'hand-written hover reveal (Tailwind variant that shows or hides)': [2, 'the Opened pane is being rebuilt (ticket 1338); its copy-path button moves to the kit reveal there'],
    'z-index literal (use a layer-* step)': [2, 'the Opened pane is being rebuilt (ticket 1338); its sticky table header moves to layer-sticky there'],
  },
  'apps/renderer/src/ui/TabPicker.tsx': { 'hand-written hover reveal (Tailwind variant that shows or hides)': [1, 'the Opened pane tabs (ticket 1338) moved the tab picker here on 22 Nov; its close button moves to the kit reveal with that pane'] },
  'apps/renderer/src/styles.css': {
    'hand-written hover reveal (CSS :hover / :focus-within rule that shows or hides)': [2, 'a permission card shows its key hints while it has focus (keyboard help, not a control); the Stop button widens to show its own word (hover on the control itself, nothing else appears)'],
  },
  'apps/renderer/src/composer/dictation/DictationButton.tsx': { 'hover state that shows something (a pointer-enter handler setting state to true)': [1, 'pointing at the mic warms the recorder; nothing is shown'] },
};

const count = (s: string, re: RegExp) => (s.match(new RegExp(re.source, re.flags)) ?? []).length;
/** The kit's own rules (styles.css "the one hover reveal" block) are the one place a reveal is written. */
const withoutKit = (rel: string, s: string) => rel.endsWith('styles.css') ? s.replace(/\[data-reveal\] \{[\s\S]*?\[data-reveal-slot\] > \* \{ grid-area: 1 \/ 1; \}/, '') : s;

describe('hover reveals and z-order (ticket 1339)', () => {
  it('every hover reveal is the kit reveal and every z-index is a layer step', () => {
    const bad: string[] = [];
    for (const [rel, raw] of files) {
      const s = withoutKit(rel, code(raw));
      for (const [rule, re] of RULES) {
        const n = count(s, re);
        const allowed = ALLOW[rel]?.[rule]?.[0] ?? 0;
        if (n > allowed) {
          const lines = s.split('\n').flatMap((l, i) => (new RegExp(re.source, re.flags.replace('g', '')).test(l) ? [`${i + 1}: ${l.trim().slice(0, 140)}`] : []));
          bad.push(`${rel}: ${rule}: ${n} (allowed ${allowed})\n    ${lines.slice(0, 4).join('\n    ')}`);
        }
      }
    }
    expect(bad, `Use ui/Reveal (revealGroup / Reveal / RevealSlot / data-reveal-in|out) for hover reveals and layer-* for z-index:\n${bad.join('\n')}`).toEqual([]);
  });

  it('the allow list only shrinks (an entry above today\'s count is stale)', () => {
    const stale: string[] = [];
    for (const [rel, rules] of Object.entries(ALLOW)) for (const [rule, [n]] of Object.entries(rules)) {
      const s = files.get(rel);
      if (s === undefined) { stale.push(`${rel}: file gone`); continue; }
      const re = RULES.find(([r]) => r === rule)?.[1];
      if (!re) { stale.push(`${rel}: unknown rule ${rule}`); continue; }
      const now = count(withoutKit(rel, code(s)), re);
      if (now < n) stale.push(`${rel}: ${rule}: allowed ${n}, found ${now}: lower it`);
    }
    expect(stale).toEqual([]);
  });

  it('catches what it is meant to catch (self-test)', () => {
    const hit = (rule: number, s: string) => count(s, RULES[rule]![1]) > 0;
    expect(hit(0, `className="opacity-0 group-hover/row:opacity-100"`)).toBe(true);
    expect(hit(0, `className="invisible group-hover:visible"`)).toBe(true);
    expect(hit(0, `className="hidden group-focus-within/x:flex"`)).toBe(true);
    expect(hit(0, `className="group-hover:hidden"`)).toBe(true);
    expect(hit(0, `className="opacity-0 focus-visible:opacity-100"`)).toBe(true);
    expect(hit(0, `className="group-hover/row:col-span-1 hover:bg-overlay-hover"`)).toBe(false);
    expect(hit(1, `.row:hover .x { opacity: 1; }`)).toBe(true);
    expect(hit(1, `.send:hover { opacity: 0.88; }`)).toBe(false);
    expect(hit(2, `onMouseEnter={() => setShow(true)}`)).toBe(true);
    expect(hit(3, `className="absolute z-10"`)).toBe(true);
    expect(hit(3, `className="z-[5]"`)).toBe(true);
    expect(hit(3, `style={{ zIndex: 3 }}`)).toBe(true);
    expect(hit(3, `a { z-index: 2; }`)).toBe(true);
    expect(hit(3, `a { z-index: var(--idx-layer-menu); }`)).toBe(false);
    expect(hit(3, `className="layer-sticky"`)).toBe(false);
  });

  it('the scale is one ordered list and every step has a layer-* utility', () => {
    const css = files.get('apps/renderer/src/styles.css') ?? '';
    const order = ['behind', 'base', 'raised', 'raised-top', 'sticky', 'float', 'popup', 'overlay', 'dialog', 'menu', 'toast', 'tooltip', 'veil'] as const;
    expect(Object.keys(layer)).toEqual([...order]);
    const values = order.map((k) => layer[k]);
    expect([...values].sort((a, b) => a - b)).toEqual(values);
    expect(new Set(values).size).toBe(values.length);
    for (const k of order) expect(css).toContain(`@utility layer-${k} { z-index: var(--idx-layer-${k}); }`);
  });
});
