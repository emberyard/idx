// IDX-538: guards the live suite selection table (scripts/live/suite-map.mjs) so it cannot drift from package.json.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url);
const load = async (name: string) => (await import(new URL(`scripts/live/${name}`, ROOT).href)) as any;
const map = await load('suite-map.mjs');
const sel = await load('select-suites.mjs');

const pkgScripts: Record<string, string> = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8')).scripts;
const liveNames: string[] = Object.keys(pkgScripts).filter((k) => k.startsWith('live:')).map((k) => k.slice(5)).filter((n) => !map.META.includes(n));

/** A concrete path the row's first glob matches. */
const sample = (glob: string) => glob.replace(/\*\*\//g, '').replace(/\*\*/g, 'x').replace(/\*/g, 'x');

describe('live suite table: one test per row', () => {
  for (const row of map.ROWS as any[]) {
    it(`${row.id}: first glob resolves to this row and selects its suites`, () => {
      const file = sample(row.globs[0]);
      expect(map.rowFor(file)?.id, `${file} should hit row ${row.id}`).toBe(row.id);
      if (row.id === 'live-scripts') return; // resolved from references, covered below
      const r = sel.select([file]);
      if (row.suites === 'none') expect(r.suites).toEqual([]);
      else if (row.suites === 'full') {
        expect(r.full).toBe(true);
        expect(r.suites).toEqual(liveNames.filter((n) => !map.MEASUREMENT.includes(n)));
      } else {
        const want = new Set<string>(row.suites);
        if (file.startsWith('apps/renderer/')) for (const s of map.SMOKE) want.add(s);
        expect(r.suites).toEqual(liveNames.filter((n) => want.has(n)));
      }
    });
  }
});

describe('live suite table: cannot drift', () => {
  it('every live:* script is reachable from a row, or listed as release-only', () => {
    const reach = new Set<string>(map.SMOKE);
    for (const row of map.ROWS as any[]) if (Array.isArray(row.suites)) row.suites.forEach((s: string) => reach.add(s));
    const orphans = liveNames.filter((n) => !reach.has(n) && !map.RELEASE_ONLY.includes(n));
    expect(orphans, `add these to a row in scripts/live/suite-map.mjs (or RELEASE_ONLY): ${orphans.join(', ')}`).toEqual([]);
  });

  it('rows name only live:* scripts that exist, and never select a release-only one', () => {
    for (const row of map.ROWS as any[]) {
      if (!Array.isArray(row.suites)) continue;
      for (const s of row.suites) {
        expect(liveNames, `row ${row.id} names unknown suite ${s}`).toContain(s);
        expect(map.RELEASE_ONLY, `row ${row.id} selects release-only ${s}`).not.toContain(s);
      }
    }
    for (const s of map.RELEASE_ONLY) expect(liveNames).toContain(s);
  });

  it('row ids are unique and the last row catches scripts/live', () => {
    const ids = (map.ROWS as any[]).map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(map.rowFor('scripts/live/anything-new.mjs')?.id).toBe('live-scripts');
  });
});

describe('live suite selection rules', () => {
  it('an unknown path means the full set', () => {
    const r = sel.select(['somewhere/new/thing.ts']);
    expect(r.full).toBe(true);
    expect(r.suites).toEqual(liveNames.filter((n) => !map.MEASUREMENT.includes(n)));
  });
  it('docs-only and changelog-only changes: none / whatsnew', () => {
    expect(sel.select(['docs/DEVELOPING.md', 'README.md', 'CLAUDE.md']).suites).toEqual([]);
    expect(sel.select(['packages/protocol/src/changelog.ts']).suites).toEqual(['whatsnew']);
  });
  it('shared core files mean the full set', () => {
    for (const f of ['package.json', 'pnpm-lock.yaml', 'packages/protocol/src/config.ts', 'apps/desktop/src/main/index.ts', 'apps/host/src/router.ts', 'scripts/live/lib.mjs'])
      expect(sel.select([f]).full, f).toBe(true);
  });
  it('a renderer change always adds the smoke set; test files add nothing', () => {
    expect(sel.select(['apps/renderer/src/archive/ArchivePage.tsx']).suites).toEqual(expect.arrayContaining(['archive', ...map.SMOKE]));
    expect(sel.select(['apps/renderer/src/archive/ArchivePage.test.tsx']).suites).toEqual([]);
  });
  it('a live script maps to the suites that run it; a fake CLI to the suites that use it', () => {
    expect(sel.select(['scripts/live/archive-check.mjs']).suites).toEqual(['archive']);
    const grok = sel.select(['scripts/live/fake-grok.mjs']).suites;
    expect(grok).toContain('grok');
    expect(sel.select(['scripts/live/brand-new-helper-nobody-uses.mjs']).full).toBe(true);
  });
});

describe('release gate (IDX-543)', () => {
  const gate = (files: string[]) => sel.select(files, { coreAsSmoke: true });
  it('smoke and post-publish lists name real suites', () => {
    for (const n of [...map.RELEASE_SMOKE, ...map.RELEASE_POST_PUBLISH]) expect(liveNames, n).toContain(n);
  });
  it('release smoke starts with lifecycle, then whatsnew, layout, and switch', () => {
    expect(map.RELEASE_SMOKE).toEqual(['lifecycle', 'whatsnew', 'layout', 'switch']);
    expect(map.releaseSmokeFirst(['switch', 'archive', 'termmem'], liveNames)).toEqual(['lifecycle', 'whatsnew', 'layout', 'switch', 'archive']);
  });
  it('a shared-core file selects only the smoke set in the gate, but still the full set in a PR', () => {
    expect(gate(['packages/protocol/src/wire.ts']).full).toBe(false);
    expect(gate(['packages/protocol/src/wire.ts']).suites).toEqual([]);
    expect(sel.select(['packages/protocol/src/wire.ts']).full).toBe(true);
  });
  it('an unmapped path still selects the full set in the gate', () => {
    expect(gate(['totally/unknown/file.xyz']).full).toBe(true);
  });
  it('leaf files keep their suites in the gate', () => {
    const r = gate(['apps/desktop/src/main/updater/updater.ts']);
    expect(r.suites).toEqual(liveNames.filter((n) => ['whatsnew', 'labsrollback'].includes(n)));
  });
  it('display4 runner is mapped to the display suite', () => {
    expect(map.rowFor('scripts/live/display-shards.mjs')?.suites).toEqual(['display']);
  });
});

describe('coverage map selection (IDX-774)', () => {
  const now = Date.parse('2026-11-01T12:00:00Z');
  const coverageMap = {
    date: '2026-11-01',
    commit: 'abc',
    sources: [
      'apps/renderer/src/archive/ArchivePage.tsx',
      'packages/protocol/src/config.ts',
      'apps/host/src/router.ts',
    ],
    suites: {
      archive: ['apps/renderer/src/archive/ArchivePage.tsx'],
      layout: ['apps/renderer/src/archive/ArchivePage.tsx', 'packages/protocol/src/config.ts'],
      sidebar: ['packages/protocol/src/config.ts'],
    },
  };
  const pick = (files: string[], map = coverageMap, when = now) => sel.select(files, { coverageMap: map, now: when });

  it('a recorded file selects only the suites that executed it', () => {
    const r = pick(['apps/renderer/src/archive/ArchivePage.tsx', 'packages/protocol/src/config.ts']);
    expect(r.full).toBe(false);
    expect(r.suites).toEqual(liveNames.filter((n) => ['archive', 'layout', 'sidebar'].includes(n)));
    expect(r.why.get('packages/protocol/src/config.ts')).toBe('coverage: layout,sidebar');
  });

  it('docs, tests and tools that no suite executed select nothing', () => {
    const r = pick(['docs/DEVELOPING.md', 'apps/renderer/src/archive/ArchivePage.test.tsx', 'scripts/live/archive-check.mjs']);
    expect(r.suites).toEqual([]);
    expect(r.full).toBe(false);
    expect(r.why.get('docs/DEVELOPING.md')).toBe('coverage: not in any suite => none');
  });

  it('a source file the map has never seen uses the suite-map row', () => {
    const r = pick(['apps/renderer/src/archive/BrandNew.tsx']);
    expect(r.full).toBe(false);
    expect(r.suites).toEqual(expect.arrayContaining(['archive', ...map.SMOKE]));
    expect(r.why.get('apps/renderer/src/archive/BrandNew.tsx')).toContain('new source file');
  });

  it('a map older than 30 days uses the suite-map row for that file', () => {
    const stale = { ...coverageMap, date: '2026-09-01' };
    const r = pick(['packages/protocol/src/config.ts'], stale);
    expect(r.full).toBe(true);
    expect(r.why.get('packages/protocol/src/config.ts')).toContain('older than 30 days');
  });
});

describe('base files (IDX-774)', () => {
  const now = Date.parse('2026-11-01T12:00:00Z');
  const names = ['archive', 'layout', 'sidebar', 'switch', 'lifecycle', 'dock', 'approvals', 'terminals', 'phone', 'usagepage', 'accounts', 'bgjobs', 'browsertabs'];
  const base = 'apps/host/src/db/migrations.ts';
  const leaf = 'apps/renderer/src/archive/ArchivePage.tsx';
  const suites: Record<string, string[]> = {};
  for (const n of names) suites[n] = [base];
  suites.archive = [base, leaf];
  const coverageMap = { date: '2026-11-01', commit: 'abc', sources: [base, leaf], suites };
  const pick = (files: string[]) => sel.select(files, { coverageMap, now });
  const smoke = JSON.parse(readFileSync(new URL('scripts/live/smoke-suites.json', ROOT), 'utf8')) as string[];

  it('names about a dozen real suites', () => {
    expect(smoke.length).toBeGreaterThanOrEqual(12);
    expect(smoke.length).toBeLessThanOrEqual(14);
    for (const n of smoke) expect(liveNames, n).toContain(n);
  });

  it('a base-only change selects the smoke set', () => {
    const r = pick([base, 'docs/DEVELOPING.md']);
    expect(r.full).toBe(false);
    expect(r.suites).toEqual(liveNames.filter((n) => smoke.includes(n)));
    expect(r.rule).toBe(`base-file change: smoke set (${r.suites.length}) ; nightly runs the rest`);
  });

  it('a mixed change selects the union of the non-base file only', () => {
    const r = pick([base, leaf]);
    expect(r.full).toBe(false);
    expect(r.suites).toEqual(['archive']);
    expect(r.rule).toBe('coverage union (1)');
  });

  it('docs-only selects nothing', () => {
    const r = pick(['docs/DEVELOPING.md', 'README.md']);
    expect(r.suites).toEqual([]);
    expect(r.full).toBe(false);
    expect(r.rule).toBe('coverage: none');
  });

  it('an unknown new source file selects the full set', () => {
    const r = pick(['apps/host/src/brand-new-module.ts']);
    expect(r.full).toBe(true);
    expect(r.suites).toEqual(liveNames.filter((n) => !map.MEASUREMENT.includes(n)));
    expect(r.why.get('apps/host/src/brand-new-module.ts')).toContain('new source file');
  });
});
