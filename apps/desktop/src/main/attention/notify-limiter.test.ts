import { describe, expect, it } from 'vitest';
import { NotifyLimiter } from './notifier';

describe('IDX-116 notification de-spam', () => {
  it('one per chat per cooldown; at most N across chats per window; the rest are held for one summary', () => {
    const l = new NotifyLimiter({ cooldownMs: 60_000, burstMax: 3, windowMs: 60_000 });
    expect(l.take('a', 0)).toBe('show');
    expect(l.take('a', 1_000)).toBe('cooldown'); // the same chat flapping: dropped
    expect(l.take('b', 2_000)).toBe('show');
    expect(l.take('c', 3_000)).toBe('show');
    expect(l.take('d', 4_000)).toBe('held');
    expect(l.take('e', 5_000)).toBe('held');
    expect(l.held).toBe(2);
    expect(l.waitMs(5_000)).toBe(55_000);
    expect(l.take('a', 61_000)).toBe('show'); // a's cooldown and the window both passed
  });

  it('76k-bell scenario: 10,000 attention flips of one chat in an hour notify at most 60 times', () => {
    const l = new NotifyLimiter({ cooldownMs: 60_000, burstMax: 3, windowMs: 60_000 });
    let shown = 0;
    for (let i = 0; i < 10_000; i++) if (l.take('spammy', i * 360) === 'show') shown++;
    expect(shown).toBeLessThanOrEqual(60);
  });

  it('forgets chats whose cooldown has passed, so the map does not grow for the life of the app', () => {
    const l = new NotifyLimiter({ cooldownMs: 1000, burstMax: 100, windowMs: 60_000 });
    for (let i = 0; i < 50; i++) expect(l.take(`s${i}`, i)).toBe('show');
    expect(l.take('later', 10_000)).toBe('show');
    expect((l as unknown as { lastBySession: Map<string, number> }).lastBySession.size).toBe(1);
  });
});
