import { DISPLAY } from '#config';
import { ios, phoneType, text, toCss, typeRoles } from '@idx/tokens';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ---------------------------------------------------------------------------------------------------------------------------------
// IDX-1173 type guard (lane Y). Spec: COLOUR-TYPE-SPEC.md §3.3 (the type scale) and §3.5 test 6 (type usage).
//
// One role per kind of text, defined once in packages/tokens (`typeRoles`, `titles`, `phoneType`, `ios.text`) and used through the utilities in
// styles.css. This guard fails the build when a component sets a size by hand: a heading without a title utility, a size off the scale, a raw
// `leading-*`, a mono size spelled by hand, or text drawn under 12 px at any Display size. Phone web and native are held to their own rules below.
//
// It is a RATCHET. A file may carry a hand-set item only if it is listed in the baselines (today's exceptions, files other lanes own that were
// in flight when this landed: sidebar, header, settings frame, palette, right panel, status marks, Inbox, approval). A listed file may use
// fewer (a stale entry shows in the test name: delete it, or lower the number) but never more; a file not listed may use none.
// ---------------------------------------------------------------------------------------------------------------------------------
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : walk(p)) : [p];
});
const files = {
  ...import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx', '!../test/**'], { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;
const rel = (k: string) => k.replace(/^\.\.\//, '');

/** Roles a component may name for a title or a label; a heading with none of them is hand-sized. */
export const TITLE_UTILITIES = ['page-title', 'section-title', 'card-title', 'group-label', 'sr-only'] as const;
const HEADING = /<h[1-6](?=[\s>])[^>]*>/g;
/** Hand-sized headings in a source: `<h1-6>` open tags with no title utility, and no `sr-only`. */
export function handSizedHeadings(src: string): number {
  let n = 0;
  for (const m of src.matchAll(HEADING)) {
    const tag = m[0];
    if (!TITLE_UTILITIES.some((u) => tag.includes(u))) n += 1;
  }
  return n;
}
/** Off-scale sizes: Tailwind's big sizes (`text-2xl`..), the retired `text-base|lg|xl` steps, and an arbitrary `text-[...]` size. */
const OFF_SCALE = /(?<![\w-])text-(?:2xl|3xl|4xl|5xl|6xl|base|lg|xl|\[[^\]]*(?:px|rem|em)\])(?![\w-])/g;
/** Line height set by hand: only the token pairs of a role set one. */
const RAW_LEADING = /(?<![\w-])leading-(?:none|tight|snug|normal|relaxed|loose|\d+|\[[^\]]+\])(?![\w-])/g;
/** Code spelled by hand: use `type-code` (a block, a command, a value in a mono face) or `type-code-inline` (a span inside a sentence). */
const HAND_CODE = /font-mono text-(?:xs|2xs|code-inline|code)(?![\w-])|text-(?:xs|2xs) font-mono(?![\w-])/g;

const count = (src: string, re: RegExp) => [...src.matchAll(re)].length;

/** Source -> allowed count. Shrink only (today's exceptions; each file belongs to a lane that was in flight). */
const BASELINE_HEADINGS: Record<string, number> = {
  'approval/ApprovalCard.tsx': 1,
  'browse/Browser.tsx': 1,
  'chat/TranscriptRow.tsx': 1,
  'cockpit/CockpitPage.tsx': 1,
  'details/CliLoadedView.tsx': 1,
  'details/DetailsView.tsx': 3,
  'details/ItemViews.tsx': 1,
  'details/MemoryView.tsx': 1,
  'orchestration/ChildrenBoard.tsx': 1,
  'panel/BrowserViewStart.tsx': 3,
  'settings/SettingsView.tsx': 4,
  'settings/TimeView.tsx': 1,
  'sidebar/NeedsYouRail.tsx': 1,
  'sidebar/ThisProject.tsx': 1,
  'sidebar/TurnList.tsx': 1,
};
const BASELINE_OFF_SCALE: Record<string, number> = {
  'approval/ApprovalCard.tsx': 2,
  'chat/SessionHeader.tsx': 1,
  'cockpit/CockpitPage.tsx': 1,
  'palette/CommandPalette.tsx': 1,
  'settings/Diagnostics.tsx': 1,
  'settings/TimeView.tsx': 1,
  'shell/TopBar.tsx': 1,
};
const BASELINE_LEADING: Record<string, number> = {
  'chat/CommandSteps.tsx': 1,
  'chat/SessionHeader.tsx': 2,
  'cockpit/CockpitPage.tsx': 1,
  'panel/BrowserView.tsx': 2,
  'settings/parts.tsx': 1,
  'shell/ProjectStrip.tsx': 1,
  'shell/TopBar.tsx': 1,
  'sidebar/SessionRow.tsx': 1,
  'ui/CliMark.tsx': 1,
  'ui/EmptyState.tsx': 1,
};
const BASELINE_HAND_CODE: Record<string, number> = {
  'chat/AgentActivity.tsx': 2,
  'chat/CommandSteps.tsx': 2,
  'chat/ElicitationCard.tsx': 1,
  'details/DetailsView.tsx': 1,
  'details/FilePreviews.tsx': 3,
  'details/ItemViews.tsx': 3,
  'details/LinesViewer.tsx': 1,
  'home/HomePage.tsx': 1,
  'panel/BrowserViewConsole.tsx': 1,
  'panel/BrowserViewStart.tsx': 1,
  'panel/DiffView.tsx': 1,
  'panel/FilesView.tsx': 1,
  'settings/About.tsx': 3,
  'settings/ClaudeCodePath.tsx': 1,
  'settings/CliBridge.tsx': 1,
  'settings/CliPathField.tsx': 1,
  'settings/Diagnostics.tsx': 2,
  'settings/DiagnosticsHistory.tsx': 3,
  'settings/IntelSettings.tsx': 1,
  'settings/McpServers.tsx': 1,
  'settings/PhoneSettings.tsx': 1,
  'settings/SharedInstructions.tsx': 1,
  'settings/TimeView.tsx': 2,
  'shell/TilesView.tsx': 1,
};

const RULES: Array<[string, (src: string) => number, Record<string, number>]> = [
  ['a heading with no title utility (use page-title, section-title, card-title or group-label)', handSizedHeadings, BASELINE_HEADINGS],
  ['a size off the type scale (text-2xl..6xl, text-base|lg|xl, text-[..])', (s) => count(s, OFF_SCALE), BASELINE_OFF_SCALE],
  ['a raw leading-* utility (the role sets the line height)', (s) => count(s, RAW_LEADING), BASELINE_LEADING],
  ['code spelled by hand (font-mono + a size): use type-code or type-code-inline', (s) => count(s, HAND_CODE), BASELINE_HAND_CODE],
];

describe('type guard: desktop', () => {
  it('scans the renderer sources', () => {
    expect(Object.keys(files).length).toBeGreaterThan(300);
    expect(handSizedHeadings('<h2 className="text-sm font-medium">x</h2>')).toBe(1);
    expect(handSizedHeadings('<h2 className="card-title">x</h2>')).toBe(0);
    expect(handSizedHeadings('<h1 className="sr-only">x</h1>')).toBe(0);
    expect(count('<p className="text-2xl text-lg leading-snug">', OFF_SCALE)).toBe(2);
    expect(count('className="text-xs leading-snug text-meta"', RAW_LEADING)).toBe(1);
    expect(count('className="font-mono text-xs"', HAND_CODE)).toBe(1);
  });
  for (const [name, measure, baseline] of RULES) {
    describe(name, () => {
      for (const [key, src] of Object.entries(files)) {
        const path = rel(key);
        const n = measure(src);
        const allowed = baseline[path] ?? 0;
        if (n === 0 && allowed === 0) continue;
        it(`${path}: ${n} (allowed ${allowed})${n < allowed ? ' STALE: lower or delete its baseline entry' : ''}`, () => {
          expect(n, `${path} has more than its baseline: use the role utilities`).toBeLessThanOrEqual(allowed);
        });
      }
      it('every baseline entry names a real file', () => {
        for (const path of Object.keys(baseline)) expect(Object.keys(files).map(rel), path).toContain(path);
      });
    });
  }

  const css = readFileSync(join(SRC, 'styles.css'), 'utf8');
  const utility = (name: string) => css.match(new RegExp(`@utility ${name} \\{([^}]*)\\}`))?.[1] ?? '';

  it('every role is a utility with its own size, line, weight (styles.css)', () => {
    for (const u of ['page-title', 'section-title', 'card-title', 'type-read', 'type-ui', 'type-button', 'type-meta', 'group-label', 'type-caption', 'type-code', 'type-code-inline', 'type-stat']) {
      const body = utility(u);
      expect(body, `${u} is not a utility`).not.toBe('');
      expect(body, u).toMatch(/font-size:/);
      expect(body, u).toMatch(/font-weight:/);
      if (u !== 'type-code-inline') expect(body, u).toMatch(/line-height:/);
    }
    expect(utility('type-caption')).toContain('0.01em');
    expect(utility('page-title')).toContain('-0.01em');
  });
  it('role weights are 400, 500 or 600 only', () => {
    for (const [name, r] of Object.entries(typeRoles)) expect(['400', '500', '600'], name).toContain(r.weight);
    for (const m of css.replace(/@font-face \{[^}]*\}/g, '').matchAll(/font-weight:\s*([^;}\s]+)/g)) expect(['400', '500', '600', 'inherit', 'var(--idx-title-page-weight)', 'var(--idx-title-section-weight)', 'var(--idx-title-card-weight)'], m[0]).toContain(m[1]);
  });
  it('the answer reads at the message box size, and its headings step down from the page title: 22 > 20 > 17 > 15', () => {
    const px = (v: string) => Number.parseFloat(v);
    expect(text.read).toEqual(['15px', '24px']);
    expect(px(text['title-page'][0])).toBeGreaterThan(px(text['md-h1'][0]));
    expect(px(text['md-h1'][0])).toBeGreaterThan(px(text['title-section'][0]));
    expect(px(text['title-section'][0])).toBeGreaterThan(px(text.read[0]));
    const prose = css.slice(css.indexOf('@utility prose-idx'));
    expect(prose).toMatch(/font-size: var\(--idx-text-read\)/);
    expect(prose).toMatch(/& h1 \{ font-size: var\(--idx-text-md-h1\)/);
    expect(prose).toMatch(/& h2 \{ font-size: var\(--idx-text-title-section\)/);
    expect(prose).toMatch(/& h3 \{ font-size: var\(--idx-text-read\)[^}]*font-weight: 600/);
    expect(prose).toMatch(/& h4, & h5, & h6 \{ font-size: var\(--idx-text-read\)[^}]*font-weight: 500/);
    expect(prose).not.toMatch(/& h[1-6][^{]*\{ font-size: 1em/);
    // no transcript rule forces the bubble or the answer to another size
    expect(css).not.toMatch(/\[role='log'\] \.text-prose/);
    expect(css).not.toMatch(/@container \(min-width: 42\.5rem\) \{ font-size/);
  });
  it('the message box, the user bubble and the answer use the one reading size', () => {
    expect(files['../composer/Composer.tsx']).toMatch(/text-read/);
    expect(files['../chat/OutgoingRows.tsx']).toMatch(/text-read/);
    expect(files['../composer/Composer.tsx']).not.toMatch(/text-prompt|text-prose/);
  });
  it('tabular numbers are the default, reading text is proportional', () => {
    expect(css).toMatch(/body \{[^}]*font-variant-numeric: tabular-nums/);
    expect(utility('type-read')).toContain('proportional-nums');
    expect(css.slice(css.indexOf('@utility prose-idx'))).toContain('proportional-nums');
    for (const k of ['caption', 'meta', 'ui', 'code', 'stat', 'button', 'header'] as const) expect(typeRoles[k].numerals, k).toBe('tabular');
  });
  it('code has one definition: type-code (block, command, value) and type-code-inline (inside a sentence, same 13 px)', () => {
    expect(utility('type-code')).toContain('--idx-font-mono');
    expect(utility('type-code-inline')).toMatch(/font-size: var\(--idx-text-code\)/);
    expect(files['../ui/InlineCode.tsx']).toContain('type-code-inline');
  });

  it('nothing is drawn under 12 px at any Display size: every step under 14 px grows with the zoom so size x zoom stays >= 12', () => {
    const zooms = Object.values(DISPLAY.scale);
    const smallest = Math.min(...zooms);
    expect(smallest).toBeLessThan(1); // Compact: the case that drew 12 px as 10.8
    const out = toCss();
    expect(out).toContain('--idx-zoom: 1;');
    expect(out).toMatch(/--idx-floor: calc\(12px \/ var\(--idx-zoom\)\);/);
    for (const [k, [fs]] of Object.entries(text)) {
      const size = Number.parseFloat(fs);
      const decl = out.match(new RegExp(`--idx-text-${k}: ([^;]+);`))?.[1] ?? '';
      expect(decl, k).not.toBe('');
      for (const z of zooms) {
        // evaluate the declaration the way CSS would at this zoom
        const drawn = (decl.startsWith('max(') ? Math.max(size, 12 / z) : size) * z;
        expect(drawn, `${k} at zoom ${z}`).toBeGreaterThanOrEqual(12 - 1e-9);
      }
    }
    for (const [k, v] of Object.entries(text)) expect(Number.parseFloat(v[0]), k).toBeGreaterThanOrEqual(12);
    expect(readFileSync(join(SRC, 'display/useDisplaySize.ts'), 'utf8')).toContain("setProperty('--idx-zoom'");
  });
});

describe('type guard: phone web', () => {
  const css = readFileSync(join(SRC, '../../phone/src/styles.css'), 'utf8');
  /** The 28 px large titles are the only 700s (the iOS convention). */
  const LARGE_TITLE = ['.large-bar h1', '.desk-letter-title', '.desk-read h2'];
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim().replace(/\s+/g, ' '), body: m[2]! }));
  it('weights are 400, 500 or 600; 700 only on the large title; no 650', () => {
    let seen = 0;
    for (const { sel, body } of rules) {
      for (const m of body.matchAll(/font-weight:\s*(\d+)/g)) {
        seen += 1;
        const w = m[1]!;
        if (w === '700') expect(LARGE_TITLE.some((l) => sel.endsWith(l) || sel === l), `700 on ${sel}`).toBe(true);
        else expect(['400', '500', '600'], `${w} on ${sel}`).toContain(w);
      }
    }
    expect(seen).toBeGreaterThan(30);
  });
  it('every font size is a type step (var(--idx-ios-*)), never an em, rem or px length', () => {
    for (const { sel, body } of rules) {
      for (const m of body.matchAll(/(?<![-\w])font-size:\s*([^;]+)/g)) expect(m[1]!.trim(), sel).toMatch(/^var\(--idx-ios-[a-z0-9]+\)$/);
    }
  });
  it('the phone roles are real steps of ios.text, and numbers that sit in columns are tabular for the whole page', () => {
    for (const [name, r] of Object.entries(phoneType)) expect(Object.keys(ios.text), name).toContain(r.step);
    expect(css).toMatch(/font-variant-numeric: tabular-nums/);
    expect(phoneType['large-title'].weight).toBe('700');
    expect(phoneType['row-title'].weight).toBe('400');
    expect(css).toMatch(/\[data-unread\] \.row-title \{ font-weight: 600; \}/);
  });
});

describe('type guard: native', () => {
  const MOBILE = join(SRC, '../../mobile/src');
  const sources = walk(MOBILE).filter((p) => /\.(ts|tsx)$/.test(p) && !/\.test\./.test(p));
  const read = (p: string) => readFileSync(p, 'utf8');
  it('every font size comes from TYPE (theme.ts is the one place that sets fontSize)', () => {
    expect(sources.length).toBeGreaterThan(30);
    const offenders = sources.filter((p) => !p.endsWith('theme.ts') && /\bfontSize\s*:/.test(read(p)));
    expect(offenders.map((p) => p.slice(MOBILE.length))).toEqual([]);
  });
  it('a title that shrinks to fit never draws under 14.5 pt (minimumFontScale >= 0.85)', () => {
    let seen = 0;
    for (const p of sources) for (const m of read(p).matchAll(/minimumFontScale=\{([\d.]+)\}/g)) { seen += 1; expect(Number(m[1]), p).toBeGreaterThanOrEqual(0.85); }
    expect(seen).toBeGreaterThan(0);
  });
  it('TYPE has a tabular-number helper and no dead steps; the weight of a selected segment or chip does not change', () => {
    const theme = read(join(MOBILE, 'theme.ts'));
    expect(theme).toMatch(/num: \{ fontVariant: \['tabular-nums'\] \}/);
    expect(theme).not.toMatch(/title2|callout/);
    expect(ios.text).not.toHaveProperty('title2');
    expect(ios.text).not.toHaveProperty('callout');
    expect(read(join(MOBILE, 'ui.tsx'))).not.toMatch(/on \? SEMIBOLD : MEDIUM/);
  });
});
