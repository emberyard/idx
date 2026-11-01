import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHANGELOG, changelogProblems, foldChangelog, foldNextEntry, fragmentProblems, type ChangelogEntry, type NamedFragment } from '../src/changelog.js';
import { CHANGELOG_LIMITS, FINISHED_LAB_NAMES, LABS } from '../src/config.js';

const entry = (over: Partial<ChangelogEntry> = {}): ChangelogEntry => ({
  version: '0.1.60', date: '2026-11-01', headlines: ['First', 'Second'], new: ['kept'], ...over,
});

describe('IDX-751 changelog fragments', () => {
  it('folds fragment lines after the entry, in ticket-key order', () => {
    const folded = foldNextEntry(entry({ headlines: ['Only'] }), [
      { key: 'IDX-20', fragment: { improved: ['later'] } },
      { key: 'IDX-3', fragment: { new: ['earlier'], fixed: ['patched'] } },
    ]);
    expect(folded.headlines).toEqual(['Only']);
    expect(folded.new).toEqual(['kept', 'earlier']);
    expect(folded.improved).toEqual(['later']);
    expect(folded.fixed).toEqual(['patched']);
    expect(foldChangelog([entry(), { version: '0.1.59', date: '2026-10-31', headlines: ['old'], new: ['o'] }], [
      { key: 'IDX-1', fragment: { fixed: ['one'] } },
    ])[1]?.fixed).toBeUndefined();
  });

  it('keeps at most the headline cap and turns the rest into New lines', () => {
    expect(CHANGELOG_LIMITS.maxHeadlines).toBe(2);
    const folded = foldNextEntry(entry(), [
      { key: 'IDX-9', fragment: { headline: 'Ninth', new: ['nine'] } },
      { key: 'IDX-8', fragment: { headline: 'Eighth' } },
    ]);
    expect(folded.headlines).toEqual(['First', 'Second']);
    expect(folded.new).toEqual(['kept', 'Eighth', 'Ninth', 'nine']);
  });

  it('fills a free headline slot before spilling', () => {
    const folded = foldNextEntry(entry({ headlines: ['Only'] }), [
      { key: 'IDX-2', fragment: { headline: 'Two' } },
      { key: 'IDX-3', fragment: { headline: 'Three', new: ['more'] } },
    ]);
    expect(folded.headlines).toEqual(['Only', 'Two']);
    expect(folded.new).toEqual(['kept', 'Three', 'more']);
  });

  it('rejects a bad shape, an unknown field and a ticket number', () => {
    expect(fragmentProblems([{ key: 'notes', fragment: { new: ['ok'] } }]).join()).toMatch(/ticket key/);
    expect(fragmentProblems([{ key: 'IDX-755-a', fragment: { fixed: ['Fine.'] } }])).toEqual([]);
    expect(fragmentProblems([{ key: 'IDX-755-b', fragment: { fixed: ['Fine.'] } }])).toEqual([]);
    expect(fragmentProblems([{ key: 'IDX-755-', fragment: { fixed: ['Fine.'] } }]).join()).toMatch(/ticket key/);
    expect(fragmentProblems([{ key: 'IDX-755-d', fragment: { improved: ['Fine.'] } }])).toEqual([]);
    expect(fragmentProblems([{ key: 'IDX-755-e', fragment: { fixed: ['Fine.'] } }])).toEqual([]);
    expect(fragmentProblems([{ key: 'IDX-755-E', fragment: { fixed: ['Fine.'] } }]).join()).toMatch(/ticket key/);
    expect(fragmentProblems([{ key: 'IDX-1', fragment: [] }]).join()).toMatch(/JSON object/);
    expect(fragmentProblems([{ key: 'IDX-1', fragment: { headlines: ['x'] } }]).join()).toMatch(/unknown field/);
    expect(fragmentProblems([{ key: 'IDX-1', fragment: { new: 'x' } }]).join()).toMatch(/list of strings/);
    expect(fragmentProblems([{ key: 'IDX-1', fragment: { fixed: ['See IDX-1'] } }]).join()).toMatch(/ticket number/);
    expect(fragmentProblems([{ key: 'IDX-1', fragment: { headline: '  spaced' } }]).join()).toMatch(/stray spaces/);
    expect(fragmentProblems([{ key: 'IDX-1', fragment: { improved: ['Fine.'] } }])).toEqual([]);
    expect(fragmentProblems([{ key: 'IDX-755-c', fragment: { improved: ['Fine.'] } }])).toEqual([]);
  });

  it('the real fragments fold into NEXT and stay plain', () => {
    const dir = join(fileURLToPath(new URL('../../..', import.meta.url)), 'packages/protocol/changelog.d');
    const fragments: NamedFragment[] = readdirSync(dir).filter((name) => name.endsWith('.json')).sort().map((name) => ({
      key: name.slice(0, -'.json'.length),
      fragment: JSON.parse(readFileSync(join(dir, name), 'utf8')) as NamedFragment['fragment'],
    }));
    // Right after a release the fragments are folded into the version and deleted, and there is no NEXT entry yet.
    if (fragments.length === 0) {
      expect(changelogProblems(CHANGELOG)).toEqual([]);
      expect(readFileSync(new URL('../src/changelog.ts', import.meta.url), 'utf8')).not.toMatch(/\/\/ NEXT \(not yet released\)/);
      return;
    }
    const shown = foldChangelog(CHANGELOG, fragments);
    expect(changelogProblems(shown)).toEqual([]);
    expect(fragmentProblems(fragments)).toEqual([]);
    // Every fragment line shows in the top (NEXT) entry, and released entries are untouched.
    const top = Object.values(shown[0] ?? {}).flat().filter((v): v is string => typeof v === 'string');
    for (const f of fragments) for (const l of Object.values(f.fragment).flat()) expect(top, f.key).toContain(l);
    expect(shown.slice(-CHANGELOG.length + 1)).toEqual(CHANGELOG.slice(-CHANGELOG.length + 1));
    const names = new Set(LABS.features.map((f) => f.name));
    const gone = new Set<string>(FINISHED_LAB_NAMES);
    for (const row of shown) for (const n of row.switches ?? []) expect(names.has(n) || gone.has(n), n).toBe(true);
  });
});
