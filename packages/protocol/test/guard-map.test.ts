// IDX-1188: scripts/ci/guard-map.json lists the tests that live in one package but read the files of another, so the quick route can run
// them when only the scanned package changed. These tests keep the map from going stale.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const lib = (await import(new URL('../../../scripts/ci/guard-map.mjs', import.meta.url).href)) as any;
const map = lib.loadGuardMap(ROOT) as { guards: { test: string; scans: string[] }[]; notGuards: Record<string, string> };
const appearance = JSON.parse(readFileSync(join(ROOT, 'scripts/ci/appearance-checks.json'), 'utf8')).files as string[];

describe('guard map (IDX-1188)', () => {
  it('every guard and every scanned path exists, and every guard sits in a workspace package', () => {
    for (const g of map.guards) {
      expect(existsSync(join(ROOT, g.test)), g.test).toBe(true);
      expect(lib.packageDirOf(g.test), g.test).not.toBe('');
      expect(g.scans.length, g.test).toBeGreaterThan(0);
      for (const s of g.scans) if (!s.startsWith('**/')) expect(existsSync(join(ROOT, s)), `${g.test} scans ${s}`).toBe(true);
    }
    for (const f of Object.keys(map.notGuards)) expect(existsSync(join(ROOT, f)), `notGuards entry ${f} no longer exists: delete it`).toBe(true);
  });

  it('a guard is a blocking test (an appearance check is not part of the gate), listed once, with a reason for every exemption', () => {
    const names = [...map.guards.map((g) => g.test), ...Object.keys(map.notGuards)];
    expect(new Set(names).size, 'a test is listed twice').toBe(names.length);
    for (const g of map.guards) expect(appearance, `${g.test} is an appearance check; the guards job cannot run it`).not.toContain(g.test);
    for (const [f, why] of Object.entries(map.notGuards)) expect(why.length, f).toBeGreaterThan(20);
  });

  it('every test that reads files and names another package is in the map', () => {
    const known = new Set([...map.guards.map((g) => g.test), ...Object.keys(map.notGuards)]);
    const missing = lib.crossPackageCandidates(ROOT).filter((f: string) => !known.has(f));
    expect(missing, `add each to guards (with the paths it scans) or to notGuards (with a reason) in scripts/ci/guard-map.json:\n${missing.join('\n')}`).toEqual([]);
  });

  it('a host-only change runs the guards that scan host, and not the host suite twice (the IDX-1166 hole)', () => {
    const got = lib.guardsFor(['apps/host/src/review/x.ts'], ['apps/host'], map);
    expect(got).toContain('apps/renderer/src/lib/constantsLint.test.ts');
    expect(got).toContain('apps/renderer/src/accounts/capabilities.test.tsx');
    expect(got).not.toContain('apps/host/test/accounts.test.ts');
  });

  it('a guard whose own package is tested is not named again, and an unrelated change names nothing', () => {
    expect(lib.guardsFor(['apps/host/src/a.ts'], ['apps/host', 'apps/renderer'], map)).not.toContain('apps/renderer/src/lib/constantsLint.test.ts');
    expect(lib.guardsFor(['apps/host/src/a.ts'], ['apps/host'], { guards: [{ test: 'apps/renderer/x.test.ts', scans: ['apps/phone/'] }] })).toEqual([]);
    expect(lib.guardsFor([], ['apps/host'], map)).toEqual([]);
  });

  it('path forms: dir/ is a prefix, **/name matches anywhere, a plain path is exact', () => {
    const m = { guards: [{ test: 'packages/protocol/t.test.ts', scans: ['a/b/', '**/package.json', 'c/d.json'] }] };
    const run = (f: string) => lib.guardsFor([f], [], m).length;
    expect([run('a/b/x.ts'), run('a/bc/x.ts'), run('apps/host/package.json'), run('package.json'), run('apps/host/package.jsonx'), run('c/d.json'), run('c/d.json2')]).toEqual([1, 0, 1, 1, 0, 1, 0]);
  });
});
