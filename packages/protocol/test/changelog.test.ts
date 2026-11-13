import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHANGELOG, changelogEntry, changelogProblems, changelogUpTo, compareVersions, parseHeadlines, renderReleaseNotes, withReleaseNotes } from '../src/changelog.js';

const appVersion = (JSON.parse(readFileSync(fileURLToPath(new URL('../../../apps/desktop/package.json', import.meta.url)), 'utf8')) as { version: string }).version;

describe('IDX-331: the changelog', () => {
  it('is well formed: newest first, dated, one or two headlines, plain words with no ticket numbers', () => {
    expect(changelogProblems(CHANGELOG)).toEqual([]);
  });
  it('has an entry for the app version, and for every release since the first', () => {
    expect(changelogEntry(appVersion)).toBeDefined();
    for (let patch = 0; patch <= 26; patch++) expect(changelogEntry(`0.1.${patch}`), `0.1.${patch}`).toBeDefined();
  });
  it('catches a bump without an entry, bad order, ticket numbers and empty entries', () => {
    expect(changelogEntry('9.9.9')).toBeUndefined();
    const e = (version: string, extra: Partial<(typeof CHANGELOG)[number]> = {}) => ({ version, date: '2026-10-01', headlines: ['A'], new: ['B'], ...extra });
    expect(changelogProblems([e('0.1.1'), e('0.1.2')]).join()).toMatch(/must come after/);
    expect(changelogProblems([e('0.1.2', { new: ['Fixed IDX-123 today'] })]).join()).toMatch(/ticket number/);
    expect(changelogProblems([e('0.1.2', { new: [] })]).join()).toMatch(/lists nothing/);
    expect(changelogProblems([e('0.1.2', { headlines: [] })]).join()).toMatch(/headlines/);
    expect(changelogProblems([e('0.1.2', { date: 'Oct 1' })]).join()).toMatch(/date/);
  });
  it('a build lists only versions up to its own', () => {
    expect(changelogUpTo('0.1.26')[0]?.version).toBe('0.1.26');
    expect(changelogUpTo('0.1.0').map((x: { version: string }) => x.version)).toEqual(['0.1.0']);
    expect(compareVersions('0.1.10', '0.1.9')).toBeGreaterThan(0);
  });
  it('release notes carry the headlines first, then New / Improved / Fixed, and the headlines read back', () => {
    const md = renderReleaseNotes(changelogEntry('0.1.25')!);
    expect(md.startsWith("## What's new in IDX 0.1.25\n\n**Rewind:")).toBe(true);
    expect(md).toMatch(/### New\n- /);
    expect(md).toMatch(/### Improved\n- /);
    expect(md).not.toMatch(/### Fixed/);
    expect(parseHeadlines(md)).toEqual(changelogEntry('0.1.25')!.headlines);
    expect(parseHeadlines('<p>HTML from the feed</p>')).toEqual([]);
    expect(parseHeadlines(undefined)).toEqual([]);
    expect(parseHeadlines('**One**\n**Two**\n**Three**', 0)).toEqual([]);
    expect(parseHeadlines('**One**\n**Two**\n**Three**', 1)).toEqual(['One']);
  });
  it('writes releaseNotes into latest-mac.yml and replaces an old block', () => {
    const yml = 'version: 0.1.28\nfiles:\n  - url: a.zip\n    sha512: x\npath: a.zip\nreleaseDate: "2026-10-18"\n';
    const once = withReleaseNotes(yml, '## T\n\n**H**\n');
    expect(once).toMatch(/\npath: a\.zip\nreleaseDate: "2026-10-18"\nreleaseNotes: \|\n  ## T\n\n  \*\*H\*\*\n$/);
    expect(withReleaseNotes(once, '**New**\n')).toBe(`${yml}releaseNotes: |\n  **New**\n`);
  });
});
