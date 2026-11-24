import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ---------------------------------------------------------------------------------------------------------------------------------
// ticket 1164 (wave 3, lane K0): the desktop kit ratchet. Spec: WAVE3-SPEC.md section 5. Same pattern as `lib/typeGuard.test.ts`.
//
// A screen may hold a hand-built control (a raw button, a raw select, a hand-made dialog, a title on a control, a kit part with a restyled box, an old
// variant name...) only if its file is listed in `kit-baseline/<top folder>.json` with a count at or above what the file has. A listed file with fewer shows
// "STALE" in its test name (lower it with `node scripts/lint/kit-baseline.mjs desktop`); a file that is not listed must have none; a count may never grow.
// `kit-baseline/_exempt.json` lists what is out of scope on purpose (the kit itself, user-content tables, the terminal host, webview chrome, the message-box
// editor), each with a reason; adding an entry needs the owner in the PR. The reader is `scripts/lint/kit-scan.cjs` (it reads JSX tags and their
// attributes, so a control written over several lines counts once, and `cn(...)` literals are read as class strings).
// ---------------------------------------------------------------------------------------------------------------------------------
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../../..');
const scan = createRequire(import.meta.url)('../../../../scripts/lint/kit-scan.cjs') as {
  scanDesktop(src: string, o?: { inUi?: boolean }): Record<string, number>;
  scanTree(root: string, surface: 'desktop'): Record<string, Record<string, number>>;
  applyExempt(tree: Record<string, Record<string, number>>, entries: ExemptEntry[]): Record<string, Record<string, number>>;
  desktopFolder(rel: string): string;
};
interface ExemptEntry { path: string; rules: '*' | string[]; reason: string }
type Tree = Record<string, Record<string, number>>;

const DIR = join(HERE, 'kit-baseline');
const exempt = JSON.parse(readFileSync(join(DIR, '_exempt.json'), 'utf8')) as ExemptEntry[];
const baselineFiles = readdirSync(DIR).filter((n) => n.endsWith('.json') && n !== '_exempt.json');
const baseline: Tree = {};
for (const n of baselineFiles) Object.assign(baseline, JSON.parse(readFileSync(join(DIR, n), 'utf8')) as Tree);
const actual = scan.applyExempt(scan.scanTree(ROOT, 'desktop'), exempt);

const RULE_HELP: Record<string, string> = {
  'raw-button': 'use Button / IconButton',
  'raw-input': 'use Input (inside Field) or SearchField',
  'raw-check': 'use Check or Switch',
  'raw-select': 'use Select',
  'raw-textarea': 'use Textarea',
  'hand-menu': 'use DropdownMenu or Listbox',
  'hand-dialog': 'use Dialog or Popover',
  'hand-tablist': 'use Tabs or Segmented',
  'raw-table': 'use Table',
  'hand-meter': 'use Meter',
  'own-floating': 'use Popover (or DropdownMenu, Tooltip)',
  'title-on-control': 'use IconButton tooltip (a Tooltip) instead of title=',
  'native-title': 'use the kit Tooltip (or Truncate for cut-off text) instead of title=; keep aria-label / aria-description for what it named',
  'kit-override': 'the kit size and variant cover it: drop the class that restyles the box (h-, px-, py-, rounded, bg-, text size)',
  'deprecated-variant': 'use primary, secondary, ghost, quiet or danger (Badge: ok, attn, danger)',
  'xs-outside-row': 'a text Button is md or sm; xs belongs in a Row trailing slot or a Chip',
  'hand-card': 'use Card',
  'hand-chip': 'use Chip or Badge',
};

describe('kit guard: desktop', () => {
  it('reads multi-line JSX and class strings (self-test)', () => {
    const multi = `export const X = () => (
      <div>
        <button
          type="button"
          onClick={() => go('a > b')}
          className="px-2"
        >x</button>
        {/* <button> in a comment */}
        <Button variant="outline" size="xs" className={cn('h-7 px-2', open && 'bg-card')}>Cancel</Button>
        <Button variant={on ? 'ghost-muted' : 'destructive'} size="xs">t</Button>
        <IconButton label="a" title="hint"><X /></IconButton>
        <input type="hidden" /><input type="file" /><input type="checkbox" /><input type="text" />
        <select /><textarea /><table />
        <div role="dialog" /><div role={x ? 'menu' : undefined} /><div role="progressbar" />
        <span className="rounded-full px-2 text-caption">c</span>
        <div className={\`rounded-lg border bg-card p-3\`} />
        <span title="t">s</span><td title={x}>c</td><iframe title="page" />
      </div>
    );
    const r = useRef<HTMLButtonElement>(null); const a = b < c; const m = new Map<string, Array<button>>();
    // <button> in a line comment
    const re = /<button>/;`;
    expect(scan.scanDesktop(multi)).toEqual({
      'raw-button': 1, 'kit-override': 1, 'deprecated-variant': 3, 'xs-outside-row': 2, 'title-on-control': 1, 'native-title': 2, 'raw-check': 1, 'raw-input': 1,
      'raw-select': 1, 'raw-textarea': 1, 'raw-table': 1, 'hand-dialog': 1, 'hand-menu': 1, 'hand-meter': 1, 'hand-chip': 1, 'hand-card': 1,
    });
  });
  it('a file with a Row or a Chip may hold xs text buttons; the kit folder is not scanned for the rules that are about call sites', () => {
    expect(scan.scanDesktop('<Row><Button size="xs">Go</Button></Row>')).toEqual({});
    expect(scan.scanDesktop('const p = useFloating(a, b, c, d);', { inUi: true })).toEqual({});
    expect(scan.scanDesktop('const p = useFloating(a, b, c, d);')).toEqual({ 'own-floating': 1 });
  });
  it('scans the renderer and finds the files that are listed', () => {
    // ticket 1164 (K2): a sanity floor, not a target: the files still holding a violation fell below 100 as the lanes converted them.
    expect(Object.keys(actual).length).toBeGreaterThan(40);
    expect(baselineFiles.length).toBeGreaterThan(8); // ticket 1164 (K6): was 20; a folder's baseline file is deleted when it reaches zero, so the floor follows the ratchet down
  });
  it('every exempt entry has a reason and matches something that exists', () => {
    for (const e of exempt) {
      expect(e.reason.length, e.path).toBeGreaterThan(10);
      expect(e.rules === '*' || Array.isArray(e.rules), e.path).toBe(true);
    }
    const all = Object.keys(scan.scanTree(ROOT, 'desktop'));
    for (const e of exempt) {
      const re = new RegExp(`^${e.path.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
      const real = readdirSync(join(ROOT, 'apps/renderer/src'), { recursive: true }).map(String).some((f) => re.test(f.split('\\').join('/')));
      expect(real || all.some((f) => re.test(f)), `${e.path} matches no file`).toBe(true);
    }
  });
  it('every baseline file holds only the files of its own folder, and every listed file still exists', () => {
    for (const n of baselineFiles) {
      const tree = JSON.parse(readFileSync(join(DIR, n), 'utf8')) as Tree;
      for (const file of Object.keys(tree)) {
        expect(scan.desktopFolder(file), `${file} is in ${n}`).toBe(n.slice(0, -5));
        expect(existsSync(join(ROOT, 'apps/renderer/src', file)), `${file} is listed but gone: delete its baseline entry`).toBe(true);
      }
    }
  });
  it('prints the totals for the PR body', () => {
    const t: Record<string, number> = {};
    for (const c of Object.values(actual)) for (const [r, n] of Object.entries(c)) t[r] = (t[r] ?? 0) + n;
    console.info(`kit guard (desktop) totals: ${Object.entries(t).sort().map(([r, n]) => `${r} ${n}`).join(', ')}`);
    expect(Object.keys(t).length).toBeGreaterThan(5);
  });

  const files = [...new Set([...Object.keys(actual), ...Object.keys(baseline)])].sort();
  for (const file of files) {
    const rules = [...new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(baseline[file] ?? {})])].sort();
    for (const rule of rules) {
      const n = actual[file]?.[rule] ?? 0;
      const allowed = baseline[file]?.[rule] ?? 0;
      it(`${file} ${rule}: ${n} (allowed ${allowed})${n < allowed ? ' STALE: lower or delete its baseline entry' : ''}`, () => {
        expect(n, `${file}: ${rule} grew past its baseline (${RULE_HELP[rule] ?? 'use the kit'})`).toBeLessThanOrEqual(allowed);
      });
    }
  }
});
