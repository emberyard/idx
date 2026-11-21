// IDX-1136: the pre-tag live check's pure parts (args, published-base pick, selector command, red-suite parse). No live run here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const pretag = (await import(new URL('../../../scripts/release/pretag-check.mjs', import.meta.url).href)) as any;

describe('pretag-check: args', () => {
  it('defaults to origin/main, no base, run mode', () => {
    expect(pretag.parsePretagArgs([])).toMatchObject({ base: '', head: 'origin/main', list: false, dry: false });
  });
  it('reads --base, --head, --list, --dry-run', () => {
    expect(pretag.parsePretagArgs(['--base', 'v0.1.78', '--head', 'abc', '--list', '--dry-run'])).toMatchObject({ base: 'v0.1.78', head: 'abc', list: true, dry: true });
  });
  it('rejects an unknown option', () => {
    expect(() => pretag.parsePretagArgs(['--bogus'])).toThrow(/unknown option/);
  });
});

describe('pretag-check: published base', () => {
  const merged = ['v0.1.79', 'v0.1.78', 'v0.1.77'];
  it('uses the feed tag when it is a release tag reachable from the head', () => {
    expect(pretag.publishedBase({ feedTag: 'v0.1.78\n', mergedTags: merged })).toBe('v0.1.78');
  });
  it('falls back to the newest merged tag when the feed is empty or unreachable', () => {
    expect(pretag.publishedBase({ feedTag: '', mergedTags: merged })).toBe('v0.1.79');
    expect(pretag.publishedBase({ feedTag: 'v9.9.9', mergedTags: merged })).toBe('v0.1.79');
  });
  it('never picks a helper tag', () => {
    expect(pretag.publishedBase({ feedTag: 'release-base-local', mergedTags: ['release-base-local', 'v0.1.78'] })).toBe('v0.1.78');
    expect(pretag.publishedBase({ feedTag: '', mergedTags: ['helper'] })).toBe('');
  });
});

describe('pretag-check: selector and verdict', () => {
  it('reuses select-suites --release-gate with the published base', () => {
    expect(pretag.selectorCommand({ base: 'v0.1.78', list: true })).toEqual(['node', 'scripts/live/select-suites.mjs', '--release-gate', '--base', 'v0.1.78', '--no-worktree', '--list']);
    expect(pretag.selectorCommand({ base: 'v0.1.78', list: false }).at(-1)).toBe('--run');
  });
  it('lists each red suite once', () => {
    expect(pretag.redSuites('FAIL live:status\nok live:dock\nFAIL live:transcript\nFAIL live:status')).toEqual(['status', 'transcript']);
    expect(pretag.redSuites('FAIL live:context-changes\nFAIL live:context-review')).toEqual(['context-changes', 'context-review']);
    expect(pretag.redSuites('all green')).toEqual([]);
  });
  it('an empty gate list still runs the full set', () => {
    expect(pretag.regressionFullCommand('both', '')).toBe('node scripts/live/select-suites.mjs --full --run');
    expect(pretag.regressionFullCommand('both', 'dock,context-changes')).toBe('node scripts/live/select-suites.mjs --full --run --except dock,context-changes');
    expect(pretag.regressionFullCommand('full', 'dock')).toBe('node scripts/live/select-suites.mjs --full --run');
    const sh = readFileSync(new URL('../../../scripts/release/regression.sh', import.meta.url), 'utf8');
    expect(sh).toContain('suite-commands.mjs');
    expect(sh).not.toContain('--except $GATE_LIST --run');
  });
});

describe('pretag-check: how the selector is started (IDX-1151)', () => {
  it('spawns node with the script as its first argument, never `node node ...`', () => {
    for (const list of [true, false]) {
      const s = pretag.selectorSpawn({ base: 'v0.1.79', list });
      expect(s.cmd).toBe('node');
      expect(s.args[0]).toBe('scripts/live/select-suites.mjs');
      expect(s.args).not.toContain('node');
      expect(s.args.at(-1)).toBe(list ? '--list' : '--run');
    }
  });
  it('main() starts the selector through selectorSpawn only', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../../../scripts/release/pretag-check.mjs', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('export async function main'));
    expect(body).not.toMatch(/sh\('node',\s*selectorCommand/);
    expect(body.match(/selectorSpawn\(/g)?.length).toBe(2);
  });
  it('runs at 3 live slots with the release priority, like the regression, unless the caller set IDX_LIVE_SLOTS', () => {
    expect(pretag.pretagEnv({ PATH: '/bin' })).toMatchObject({ PATH: '/bin', LIVE_PRIORITY: 'release', IDX_LIVE_SLOTS: '3' });
    expect(pretag.pretagEnv({ IDX_LIVE_SLOTS: '2' }).IDX_LIVE_SLOTS).toBe('2');
  });
});
