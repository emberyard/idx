// IDX-1630: the day's build number and the additive manifest fields.
//   node --test scripts/nightly/build-number.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { manifestAfterCrash } from './apply.mjs';
import { buildRef, localDay, nextBuildOfDay } from './build-number.mjs';

// Local-time fixtures (the script runs in the person's zone, so the test builds its times from local fields).
const at = (y, mo, d, h, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).toISOString();

describe('nextBuildOfDay', () => {
  it('starts at 1 with no manifest and on a new day', () => {
    assert.deepEqual(nextBuildOfDay(null, at(2026, 12, 3, 9)), { day: '2026-12-03', n: 1 });
    const m = { buildDay: { date: '2026-12-02', n: 7 }, builtAt: at(2026, 12, 2, 22), buildOfDay: 7 };
    assert.equal(nextBuildOfDay(m, at(2026, 12, 3, 0, 0, 1)).n, 1, 'the day after 7 builds starts again at 1');
  });
  it('two builds on one day get 1 then 2, also when the counter is missing (old manifest with a staged build)', () => {
    const first = nextBuildOfDay({}, at(2026, 12, 3, 9));
    const m = { buildDay: { date: first.day, n: first.n } };
    assert.equal(nextBuildOfDay(m, at(2026, 12, 3, 15)).n, 2);
    const noCounter = { staged: { sha: 'a', builtAt: at(2026, 12, 3, 9), buildOfDay: 3 } };
    assert.equal(nextBuildOfDay(noCounter, at(2026, 12, 3, 15)).n, 4);
  });
  it('midnight edge: 23:59:59 and 00:00:00 are different days', () => {
    assert.equal(localDay(at(2026, 12, 3, 23, 59, 59)), '2026-12-03');
    assert.equal(localDay(at(2026, 12, 4, 0, 0, 0)), '2026-12-04');
    const m = { buildDay: { date: '2026-12-03', n: 5 } };
    assert.equal(nextBuildOfDay(m, at(2026, 12, 3, 23, 59, 59)).n, 6);
    assert.equal(nextBuildOfDay(m, at(2026, 12, 4, 0, 0, 0)).n, 1);
  });
});

describe('manifest compatibility', () => {
  const oldManifest = { schema: 1, sha: 'a'.repeat(40), short: 'aaaaaaaaa', builtAt: at(2026, 12, 2, 9), protocolVersion: 3, prs: [{ number: 1, title: 'x' }], previous: { sha: 'b'.repeat(40), builtAt: at(2026, 12, 1, 9), prs: [] }, staged: null, phone: null };
  it('a new record keeps every field an old reader uses, with the same values', () => {
    const built = { sha: 'c'.repeat(40), builtAt: at(2026, 12, 3, 9), prs: [{ number: 2, title: 'y' }], buildOfDay: 1, baseVersion: '0.1.90' };
    const staged = buildRef(built);
    const next = { ...oldManifest, staged, buildDay: { date: '2026-12-03', n: 1 } };
    for (const k of ['schema', 'sha', 'short', 'builtAt', 'protocolVersion', 'previous', 'phone']) assert.deepEqual(next[k], oldManifest[k], k);
    assert.equal(next.staged.sha, built.sha);
    assert.equal(next.staged.builtAt, built.builtAt);
    assert.deepEqual(next.staged.prs, built.prs);
    assert.equal(JSON.parse(JSON.stringify(next)).staged.buildOfDay, 1, 'the new fields survive a write and read');
  });
  it('a record without the new fields reads as an old build: nothing invented, nothing thrown', () => {
    const ref = buildRef({ sha: 'a', builtAt: 't' });
    assert.deepEqual(ref, { sha: 'a', builtAt: 't' });
    assert.equal(nextBuildOfDay(oldManifest, at(2026, 12, 2, 18)).n, 1, 'an old record has no number to continue from');
  });
  it('the manifest rebuilt after a crash carries the number and base version, and still names the same commits', () => {
    const m = { ...oldManifest, staged: { sha: 'c', builtAt: 't', buildOfDay: 2, baseVersion: '0.1.90' } };
    const fixed = manifestAfterCrash(m, { sha: 'c', builtAt: 't', protocolVersion: 3, prs: [], buildOfDay: 2, baseVersion: '0.1.90' });
    assert.equal(fixed.sha, 'c');
    assert.equal(fixed.buildOfDay, 2);
    assert.equal(fixed.baseVersion, '0.1.90');
    assert.equal(fixed.previous.sha, oldManifest.sha);
    assert.equal(manifestAfterCrash(m, { sha: 'c', builtAt: 't' }).buildOfDay, undefined, 'an installed build file from before this change');
  });

  it('both build paths (full and quick) stage a record with the number of the day and the base version', () => {
    const src = readFileSync(new URL('./update.mjs', import.meta.url), 'utf8');
    const staged = src.split('\n').filter((l) => /writeJson\(MANIFEST, \{ \.\.\.\(m \?\? /.test(l) && l.includes('staged:'));
    assert.equal(staged.length, 2, 'a full and a quick build');
    for (const l of staged) assert.match(l, /staged: buildRef\(\{ sha, builtAt: info\.builtAt, prs, buildOfDay: info\.buildOfDay, baseVersion: info\.baseVersion \}\)/);
  });

  it('the label never changes which commit is staged: the record keeps the full sha', () => {
    const r = buildRef({ sha: 'abc123', builtAt: 't', buildOfDay: 3, baseVersion: '0.1.98' });
    assert.equal(r.sha, 'abc123');
  });
});
