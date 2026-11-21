import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHANGELOG, CHANGELOG_GROUPS, changelogProblems, entryFromFragments, foldChangelog, foldNextEntry, fragmentProblems, nextPatchVersion, parseHeadlines, presentChangelog, renderReleaseNotes, type ChangelogEntry, type NamedFragment } from '../src/changelog.js';
import { CHANGELOG_LIMITS, FINISHED_LAB_NAMES, LABS, WHATS_NEW } from '../src/config.js';

const entry = (over: Partial<ChangelogEntry> = {}): ChangelogEntry => ({
  version: '0.1.60', date: '2026-11-01', headlines: ['First', 'Second'], new: ['kept'], ...over,
});

// The next patch after whatever the real changelog tops out at, so these tests do not collide with the release that just shipped.
const NEXT = nextPatchVersion(CHANGELOG[0]!.version);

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

  it('keeps at most the headline cap and replies the rest into New lines', () => {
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
    const source = readFileSync(new URL('../src/changelog.ts', import.meta.url), 'utf8');
    const hasNext = /^[ \t]*\/\/ NEXT \(not yet released\)[ \t]*$/m.test(source);
    // Right after a release the fragments are folded into the version and deleted, and there is no NEXT entry yet.
    if (fragments.length === 0) {
      expect(changelogProblems(CHANGELOG)).toEqual([]);
      expect(hasNext).toBe(false);
      return;
    }
    const shown = presentChangelog(CHANGELOG, fragments, {
      hasNext,
      version: nextPatchVersion(CHANGELOG[0]!.version),
      date: '2026-11-01',
      maxHeadlines: CHANGELOG_LIMITS.maxHeadlines,
    });
    expect(changelogProblems(shown)).toEqual([]);
    expect(fragmentProblems(fragments)).toEqual([]);
    // Every fragment line shows in the top (NEXT) entry, and released entries are untouched.
    const top = Object.values(shown[0] ?? {}).flat().filter((v): v is string => typeof v === 'string');
    for (const f of fragments) for (const l of Object.values(f.fragment).flat()) expect(top, f.key).toContain(l);
    expect(shown.slice(1)).toEqual(hasNext ? CHANGELOG.slice(1) : [...CHANGELOG]);
    const names = new Set(LABS.features.map((f) => f.name));
    const gone = new Set<string>(FINISHED_LAB_NAMES);
    for (const row of shown) for (const n of row.switches ?? []) expect(names.has(n) || gone.has(n), n).toBe(true);
  });

  it('builds the next patch from fragments when there is no NEXT entry', () => {
    const fragments: NamedFragment[] = [
      { key: 'IDX-20', fragment: { headline: 'Later', new: ['from later'] } },
      { key: 'IDX-3', fragment: { headline: 'Earlier', fixed: ['patched'] } },
    ];
    const date = '2026-04-01';
    expect(nextPatchVersion('0.1.62')).toBe('0.1.63');
    const built = entryFromFragments(fragments, NEXT, date, CHANGELOG_LIMITS.maxHeadlines);
    expect(built.version).toBe(NEXT);
    expect(built.date).toBe(date);
    expect(built.headlines).toEqual(['Earlier', 'Later']);
    expect(built.headlines).toHaveLength(CHANGELOG_LIMITS.maxHeadlines);
    expect(built.new).toEqual(['from later']);
    expect(built.fixed).toEqual(['patched']);
    const capped = entryFromFragments(fragments, NEXT, date, 1);
    expect(capped.headlines).toEqual(['Earlier']);
    expect(capped.new).toEqual(['Later', 'from later']);
    expect(changelogProblems([built, ...CHANGELOG])).toEqual([]);
    const shown = presentChangelog(CHANGELOG, fragments, { hasNext: false, version: NEXT, date });
    expect(shown[0]).toEqual(built);
    expect(shown.slice(1)).toEqual([...CHANGELOG]);
  });

  it('moves the first new line of each fragment into headlines when none set one', () => {
    const fragments: NamedFragment[] = [
      { key: 'IDX-20', fragment: { new: ['Later first', 'Later rest'] } },
      { key: 'IDX-3', fragment: { new: ['Earlier first'] } },
    ];
    const built = entryFromFragments(fragments, NEXT, '2026-11-01', CHANGELOG_LIMITS.maxHeadlines);
    expect(built.headlines).toEqual(['Earlier first', 'Later first']);
    expect(built.new).toEqual(['Later rest']);
    expect(built.improved).toBeUndefined();
    expect(changelogProblems([built])).toEqual([]);
    const notes = renderReleaseNotes(built);
    expect(parseHeadlines(notes)).toEqual(built.headlines);
    expect(notes).not.toContain('- Earlier first');
    expect(notes).not.toContain('- Later first');
    expect(notes).toContain('- Later rest');
    const shown = presentChangelog(CHANGELOG, fragments, { hasNext: false, version: NEXT, date: '2026-11-01', maxHeadlines: CHANGELOG_LIMITS.maxHeadlines });
    expect(renderReleaseNotes(shown[0]!)).toBe(notes);
  });

  it('promotes improved lines only when nothing is new', () => {
    const built = entryFromFragments([
      { key: 'IDX-2', fragment: { improved: ['Second improve', 'kept improve'] } },
      { key: 'IDX-1', fragment: { improved: ['First improve'] } },
    ], NEXT, '2026-11-01');
    expect(built.headlines).toEqual(['First improve', 'Second improve']);
    expect(built.improved).toEqual(['kept improve']);
    expect(built.new).toBeUndefined();
    expect(changelogProblems([built])).toEqual([]);
  });

  it('promotes fixed lines only when nothing is new or improved', () => {
    const built = entryFromFragments([
      { key: 'IDX-4', fragment: { fixed: ['Only fix', 'still fixed'] } },
    ], NEXT, '2026-11-01');
    expect(built.headlines).toEqual(['Only fix']);
    expect(built.fixed).toEqual(['still fixed']);
    expect(changelogProblems([built])).toEqual([]);
  });

  it('leaves section lines in place when one fragment already has a headline', () => {
    const built = entryFromFragments([
      { key: 'IDX-2', fragment: { new: ['Stays new'] } },
      { key: 'IDX-1', fragment: { headline: 'Real', improved: ['Stays improved'] } },
    ], NEXT, '2026-11-01', CHANGELOG_LIMITS.maxHeadlines);
    expect(built.headlines).toEqual(['Real']);
    expect(built.new).toEqual(['Stays new']);
    expect(built.improved).toEqual(['Stays improved']);
  });

  it('still rejects a fragment problem when the entry would be built from fragments', () => {
    const fragments = [{ key: 'IDX-1', fragment: { headline: 'Fine', new: ['See IDX-1'] } }];
    expect(fragmentProblems(fragments).join()).toMatch(/ticket number/);
    const built = entryFromFragments(fragments, NEXT, '2026-11-01');
    expect(changelogProblems([built]).join()).toMatch(/ticket number/);
  });

  it('keeps folding fragments into an existing NEXT entry', () => {
    const fragments: NamedFragment[] = [{ key: 'IDX-9', fragment: { fixed: ['patched'] } }];
    const shown = presentChangelog(CHANGELOG, fragments, { hasNext: true, version: '9.9.9', date: '2026-11-01' });
    expect(shown).toHaveLength(CHANGELOG.length);
    expect(shown[0]!.version).toBe(CHANGELOG[0]!.version);
    expect(shown[0]!.fixed).toContain('patched');
    expect(shown.slice(1)).toEqual(CHANGELOG.slice(1));
  });
  it('keeps an untagged line visible and a behind mark or behind list internal (IDX-752)', () => {
    expect(WHATS_NEW.see).toBe(CHANGELOG_GROUPS.see);
    expect(WHATS_NEW.behind).toBe(CHANGELOG_GROUPS.behind);
    const folded = foldNextEntry(entry({ headlines: ['Only'] }), [
      { key: 'IDX-2', fragment: { new: ['Shown.', '[behind] The runner waits.'], behind: ['The release check reads the mark.'] } },
    ]);
    expect(folded.new).toEqual(['kept', 'Shown.']);
    expect(folded.behind).toEqual(['The runner waits.', 'The release check reads the mark.']);
    expect(fragmentProblems([{ key: 'IDX-2', fragment: { new: ['[behind] The runner waits.'] } }])).toEqual([]);
    expect(fragmentProblems([{ key: 'IDX-2', fragment: { headline: '[behind] Hidden headline' } }]).join()).toMatch(/headline/);
    expect(fragmentProblems([{ key: 'IDX-2', fragment: { behind: ['[behind] '] } }]).join()).toMatch(/empty/);
    const built = entryFromFragments([
      { key: 'IDX-4', fragment: { new: ['[behind] Only internal.', 'People see this.'] } },
    ], NEXT, '2026-11-02');
    expect(built.headlines).toEqual(['People see this.']);
    expect(built.behind).toEqual(['Only internal.']);
    expect(renderReleaseNotes(built)).toContain(`### ${CHANGELOG_GROUPS.behind}`);
    expect(renderReleaseNotes(built)).toContain('- Only internal.');
    expect(renderReleaseNotes(built)).not.toContain('[behind]');
  });

  it('an internal-only release is valid, and a release with no lines is not', () => {
    const built = entryFromFragments([
      { key: 'IDX-9', fragment: { behind: ['The runner waits for the index.'] } },
    ], NEXT, '2026-11-13', CHANGELOG_LIMITS.maxHeadlines);
    expect(built.headlines).toEqual([]);
    expect(built.new).toBeUndefined();
    expect(built.improved).toBeUndefined();
    expect(built.fixed).toBeUndefined();
    expect(built.behind).toEqual(['The runner waits for the index.']);
    expect(changelogProblems([built])).toEqual([]);
    const notes = renderReleaseNotes(built);
    expect(notes).toContain(`### ${CHANGELOG_GROUPS.behind}`);
    expect(notes).toContain('- The runner waits for the index.');
    expect(notes).not.toMatch(/\*\*[^*]+\*\*/);
    const marked = entryFromFragments([
      { key: 'IDX-8', fragment: { new: ['[behind] Only the check changed.'] } },
    ], NEXT, '2026-11-13');
    expect(marked.headlines).toEqual([]);
    expect(marked.behind).toEqual(['Only the check changed.']);
    expect(changelogProblems([marked])).toEqual([]);
    expect(changelogProblems([{ version: NEXT, date: '2026-11-13', headlines: [] }]).join()).toMatch(/lists nothing|headlines/);
    expect(changelogProblems([{ version: NEXT, date: '2026-11-13', headlines: [], behind: [] }]).join()).toMatch(/lists nothing|headlines/);
    expect(changelogProblems([{ version: NEXT, date: '2026-11-13', headlines: [], removed: ['The old row is gone.'] }]).join()).toMatch(/headlines/);
  });

  it('one fragment with one line still builds a well-formed entry (IDX-769)', () => {
    const built = entryFromFragments([{ key: 'IDX-9', fragment: { new: ['A single plain line.'] } }], NEXT, '2026-11-01', CHANGELOG_LIMITS.maxHeadlines);
    expect(built.headlines).toEqual(['A single plain line.']);
    expect(built.new).toEqual(['A single plain line.']);
    expect(changelogProblems([built, ...CHANGELOG])).toEqual([]);
    const fixedOnly = entryFromFragments([{ key: 'IDX-9', fragment: { fixed: ['Only a fix.'] } }], NEXT, '2026-11-01', CHANGELOG_LIMITS.maxHeadlines);
    expect(changelogProblems([fixedOnly, ...CHANGELOG])).toEqual([]);
  });
});
