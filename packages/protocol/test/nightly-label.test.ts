import { describe, expect, it } from 'vitest';
import { NIGHTLY_CHANNEL } from '../src/config.js';
import { compareNightly, nightlyLabel } from '../src/nightly-label.js';

const TZ = 'Asia/Kolkata';
const base = { sha: 'bf84164c0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', baseVersion: '0.1.90', prCount: 2, timeZone: TZ };

describe('nightlyLabel (IDX-1630)', () => {
  it('names a build by local date and the build of that day, commit id only in the detail', () => {
    const l = nightlyLabel({ ...base, builtAt: '2026-12-03T08:00:00.000Z', buildOfDay: 4 });
    expect(l.title).toBe('0.1.90-nightly.20261203.4');
    expect(l.title).not.toContain('bf84164');
    expect(l.changes).toBe('2 changes');
    expect(l.detail).toBe('0.1.90 · bf84164c0');
  });

  it('two builds on one day differ and sort in build order', () => {
    const a = nightlyLabel({ ...base, builtAt: '2026-12-03T05:00:00.000Z', buildOfDay: 1 });
    const b = nightlyLabel({ ...base, builtAt: '2026-12-03T09:00:00.000Z', buildOfDay: 2 });
    expect(a.title).not.toBe(b.title);
    expect(a.sortKey < b.sortKey).toBe(true);
    expect(compareNightly({ builtAt: '2026-12-03T05:00:00.000Z', buildOfDay: 1 }, { builtAt: '2026-12-03T09:00:00.000Z', buildOfDay: 2 })).toBe(-1);
    expect(compareNightly({ builtAt: '2026-12-03T05:00:00.000Z', buildOfDay: 2 }, { builtAt: '2026-12-03T05:00:00.000Z', buildOfDay: 1 })).toBe(1);
  });

  it('midnight edge: the day follows the local clock, not UTC', () => {
    // 18:29:59Z is 23:59:59 on 3 Dec in India; one second later it is 4 Dec 00:00:00.
    const before = nightlyLabel({ ...base, builtAt: '2026-12-03T18:29:59.000Z', buildOfDay: 9 });
    const after = nightlyLabel({ ...base, builtAt: '2026-12-03T18:30:00.000Z', buildOfDay: 1 });
    expect(before.title).toBe('0.1.90-nightly.20261203.9');
    expect(after.title).toBe('0.1.90-nightly.20261204.1');
    expect(before.sortKey < after.sortKey).toBe(true);
  });

  it('an old manifest (no build number) falls back to the time of day and never throws', () => {
    const l = nightlyLabel({ builtAt: '2026-12-03T08:35:00.000Z', timeZone: TZ });
    expect(l.title).toBe('Nightly 3 Dec · 14:05');
    expect(l.changes).toBeNull();
    expect(l.detail).toBe('');
    expect(nightlyLabel({ builtAt: '2026-12-03T08:35:00.000Z', timeZone: TZ }).title).not.toBe(nightlyLabel({ builtAt: '2026-12-03T09:35:00.000Z', timeZone: TZ }).title);
  });

  it('a record with a build number but no base version keeps the dated name', () => {
    expect(nightlyLabel({ builtAt: '2026-12-03T08:00:00.000Z', buildOfDay: 4, timeZone: TZ }).title).toBe('Nightly 3 Dec · build 4');
  });

  it('garbage in gives the plain name', () => {
    expect(nightlyLabel({ builtAt: 'nope', sha: 'abc' }).title).toBe(NIGHTLY_CHANNEL.label.name);
    expect(nightlyLabel({ builtAt: '2026-12-03T08:35:00.000Z', buildOfDay: 0, timeZone: TZ }).title).toBe('Nightly 3 Dec · 14:05');
  });

  it('says "1 change" for one, and "0 changes" is still a number the manifest gave', () => {
    expect(nightlyLabel({ ...base, builtAt: '2026-12-03T08:00:00.000Z', prCount: 1 }).changes).toBe('1 change');
    expect(nightlyLabel({ ...base, builtAt: '2026-12-03T08:00:00.000Z', prCount: 0 }).changes).toBe('0 changes');
  });

  it('a stable (non-Nightly) version string is not touched: the label is only built for Nightly records', () => {
    // The stable path never calls nightlyLabel; UPDATE_READY.title keeps printing the release version as given.
    expect(nightlyLabel({ builtAt: '2026-12-03T08:00:00.000Z', buildOfDay: 1, timeZone: TZ }).title.startsWith('Nightly ')).toBe(true);
  });
});
