import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ---------------------------------------------------------------------------------------------------------------------------------
// ticket 1164 (wave 3, lane K0): the phone web kit ratchet. Spec: WAVE3-SPEC.md section 5.
//
// Raw `<button>`, `<input>`, `<select>`, `<textarea>`, a hand-made `role="dialog"` and the class words of the kit's components (`btn`, `chip`, `pill`, `tag`,
// `row`, `card`, `sheet`, `notice`, `banner`, `empty`, `meter`, `seg`, `switch`) may be used outside `src/kit/` only in the files, and only as many times, as
// `kit-baseline.json` lists. A listed file with fewer shows STALE in its test name (lower it: `node scripts/lint/kit-baseline.mjs phone`); an unlisted file
// must have none; nothing may grow. Lane K4 lowered it to empty (the exit target): a new hand-built control now fails here at once. The reader is `scripts/lint/kit-scan.cjs`.
// ---------------------------------------------------------------------------------------------------------------------------------
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../../..');
const scan = createRequire(import.meta.url)('../../../../scripts/lint/kit-scan.cjs') as {
  scanPhone(src: string): Record<string, number>;
  scanTree(root: string, surface: 'phone'): Record<string, Record<string, number>>;
};
type Tree = Record<string, Record<string, number>>;
const baseline = JSON.parse(readFileSync(join(HERE, 'kit-baseline.json'), 'utf8')) as Tree;
const actual = scan.scanTree(ROOT, 'phone');

describe('kit guard: phone web', () => {
  it('counts raw elements and class words over several lines (self-test)', () => {
    const src = `export const A = () => (
      <div className={\`row \${on ? 'row-lead' : ''}\`}>
        <button
          type="button"
          className="btn btn-primary btn-wide"
        >x</button>
        {/* <button className="btn"> in a comment */}
        <section role="dialog" className="sheet sheet-high" />
        <input type="hidden" /><input type="text" className="field" /><select /><textarea />
        <span className="pill pill-\${risk}" />
        <p className="cardinal rowing">not the kit</p>
      </div>
    );`;
    expect(scan.scanPhone(src)).toEqual({
      'class:row': 2, 'raw-button': 1, 'class:btn': 3, 'hand-dialog': 1, 'class:sheet': 2, 'raw-input': 1, 'raw-select': 1, 'raw-textarea': 1, 'class:pill': 2,
    });
  });
  it('scans the phone app and the kit folder is out of the count', () => {
    expect(Object.keys(actual).some((f) => f.startsWith('kit/'))).toBe(false);
    expect(scan.scanPhone('<button className="btn">x</button>')).toEqual({ 'raw-button': 1, 'class:btn': 1 });
    expect(existsSync(join(HERE, 'index.ts'))).toBe(true);
  });
  it('prints the totals for the PR body', () => {
    const t: Record<string, number> = {};
    for (const c of Object.values(actual)) for (const [r, n] of Object.entries(c)) t[r] = (t[r] ?? 0) + n;
    console.info(`kit guard (phone web) totals: ${Object.entries(t).sort().map(([r, n]) => `${r} ${n}`).join(', ')}`);
    // IDX-1164 K4: the phone web app is at the wave 3 exit target: no raw control and no class-string component outside src/kit.
    expect(t).toEqual({});
  });
  it('every listed file still exists', () => {
    for (const file of Object.keys(baseline)) expect(existsSync(join(ROOT, 'apps/phone/src', file)), `${file} is listed but gone: delete its baseline entry`).toBe(true);
  });
  const files = [...new Set([...Object.keys(actual), ...Object.keys(baseline)])].sort();
  for (const file of files) {
    for (const rule of [...new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(baseline[file] ?? {})])].sort()) {
      const n = actual[file]?.[rule] ?? 0;
      const allowed = baseline[file]?.[rule] ?? 0;
      it(`${file} ${rule}: ${n} (allowed ${allowed})${n < allowed ? ' STALE: lower or delete its baseline entry' : ''}`, () => {
        expect(n, `${file}: ${rule} grew past its baseline: use the kit component from src/kit`).toBeLessThanOrEqual(allowed);
      });
    }
  }
});
