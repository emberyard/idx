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
