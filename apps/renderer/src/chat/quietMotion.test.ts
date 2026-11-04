import { LIVE_STATUS } from '#config';
import { describe, expect, it } from 'vitest';
import { quietMark } from './quietMotion';

// IDX-942: a working mark moves only while the work visibly goes on.
describe('quietMark', () => {
  const now = 10_000_000;
  const base = { working: true, liveKnown: true, live: true, lastSignalAt: now - 1000, now };
  it('a chat that is not working never has a working mark to quiet', () => {
    expect(quietMark({ ...base, working: false, live: false })).toBe(false);
  });
  it('moves while the CLI runs and said something lately', () => {
    expect(quietMark(base)).toBe(false);
  });
  it('stands still when the CLI process is not running (a crashed or exited CLI under a status left on working)', () => {
    expect(quietMark({ ...base, live: false })).toBe(true);
  });
  it('does not call a chat stopped before the live list has loaded', () => {
    expect(quietMark({ ...base, liveKnown: false, live: false })).toBe(false);
  });
  it('stands still once the chat has said nothing for the quiet bound, and moves again on its next word', () => {
    expect(quietMark({ ...base, lastSignalAt: now - LIVE_STATUS.quietHintMs + 1 })).toBe(false);
    expect(quietMark({ ...base, lastSignalAt: now - LIVE_STATUS.quietHintMs })).toBe(true);
  });
  it('with no word since the window opened, counts from when it started listening', () => {
    expect(quietMark({ ...base, lastSignalAt: undefined, since: now - 1000 })).toBe(false);
    expect(quietMark({ ...base, lastSignalAt: undefined, since: now - LIVE_STATUS.quietHintMs - 1 })).toBe(true);
  });
});
