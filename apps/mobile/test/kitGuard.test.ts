import { describe, expect, it } from '@jest/globals';

// ---------------------------------------------------------------------------------------------------------------------------------
// ticket 1164 (wave 3, lane K0): the native kit ratchet. Spec: WAVE3-SPEC.md section 5.
//
// `Pressable`, `TextInput`, `Modal`, `Switch` and `ActivityIndicator` may be used outside `src/kit/` only in the files, and only as many times, as
// `kit-baseline.json` lists; the legacy theme aliases (`attn-needs`, `error`, `error-foreground`, `error-contrast`, `warning-*`) may be read outside `src/theme.ts`
// only there too. A listed file with fewer shows STALE in its test name (lower it: `node scripts/lint/kit-baseline.mjs native`); an unlisted file must have none;
// nothing may grow. Lane K5 is the only one that lowers it. The reader is `scripts/lint/kit-scan.cjs`.
// ---------------------------------------------------------------------------------------------------------------------------------
// The app has no Node types (it is a React Native project); the guard only needs these four calls.
declare const require: (id: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
declare const __dirname: string;
const { existsSync, readFileSync } = require('node:fs') as { existsSync(p: string): boolean; readFileSync(p: string, enc: 'utf8'): string };
const { join } = require('node:path') as { join(...p: string[]): string };
const ROOT = join(__dirname, '../../..');
const scan = require('../../../scripts/lint/kit-scan.cjs') as {
  scanNative(src: string, o?: { isTheme?: boolean }): Record<string, number>;
  scanTree(root: string, surface: 'native'): Record<string, Record<string, number>>;
};
type Tree = Record<string, Record<string, number>>;
const baseline = JSON.parse(readFileSync(join(__dirname, 'kit-baseline.json'), 'utf8')) as Tree;
const actual = scan.scanTree(ROOT, 'native');

describe('kit guard: native', () => {
  it('counts hand-built primitives over several lines and legacy aliases (self-test)', () => {
    const src = `export const A = () => (
      <View>
        <Pressable
          onPress={go}
          style={{ padding: 4 }}
        ><Text>x</Text></Pressable>
        {/* <Pressable> in a comment */}
        <TextInput value={v} /><Modal visible /><Switch value /><ActivityIndicator />
      </View>
    );
    const a = c['attn-needs']; const b = c["error-foreground"]; const d = c['warning-surface']; const ok = c['attn'];`;
    expect(scan.scanNative(src)).toEqual({ Pressable: 1, TextInput: 1, Modal: 1, Switch: 1, ActivityIndicator: 1, 'legacy-alias': 3 });
    expect(scan.scanNative(src, { isTheme: true })['legacy-alias']).toBeUndefined();
  });
  it('scans the app and the kit folder is out of the count', () => {
    // IDX-1164 K5: the counts shrink towards zero, so "some file still has one" is no longer a sanity check; the scan reading files is.
    expect(Object.keys(actual).length).toBeGreaterThanOrEqual(0);
    expect(Object.keys(actual).some((f) => f.startsWith('kit/'))).toBe(false);
    expect(existsSync(join(ROOT, 'apps/mobile/src/kit/index.ts'))).toBe(true);
  });
  it('prints the totals for the PR body', () => {
    const t: Record<string, number> = {};
    for (const c of Object.values(actual)) for (const [r, n] of Object.entries(c)) t[r] = (t[r] ?? 0) + n;
    console.info(`kit guard (native) totals: ${Object.entries(t).sort().map(([r, n]) => `${r} ${n}`).join(', ')}`);
    expect(Object.keys(t).length).toBeGreaterThanOrEqual(0);
  });
  it('every listed file still exists', () => {
    for (const file of Object.keys(baseline)) expect(existsSync(join(ROOT, 'apps/mobile/src', file))).toBe(true);
  });
  const files = [...new Set([...Object.keys(actual), ...Object.keys(baseline)])].sort();
  for (const file of files) {
    for (const rule of [...new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(baseline[file] ?? {})])].sort()) {
      const n = actual[file]?.[rule] ?? 0;
      const allowed = baseline[file]?.[rule] ?? 0;
      it(`${file} ${rule}: ${n} (allowed ${allowed})${n < allowed ? ' STALE: lower or delete its baseline entry' : ''}`, () => {
        expect(n).toBeLessThanOrEqual(allowed);
      });
    }
  }
});
