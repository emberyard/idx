import { describe, expect, it } from 'vitest';
import { billedPerToken } from '../src/config.js';
import { quotaGate, workerPickOrder, type GateAccount } from '../src/config-orchestration.js';
import { accountSignedOut, limitReadingExpired, limitRoomAgain, limitView } from '../src/limit-view.js';
import type { AccountUsage } from '../src/schemas/entities.js';

const DAY = 86_400_000;
const NOW = 100 * DAY;
const usage = (windows: AccountUsage['windows'], extra: Partial<AccountUsage> = {}): AccountUsage => ({ accountId: 'a', windows, updatedAt: NOW, ...extra });
const acc = (id: string, percent?: number, extra: Partial<GateAccount> = {}): GateAccount => ({ id, label: id, provider: 'claude', metered: false, windows: percent === undefined ? [] : [{ id: 'five_hour', percent }], ...extra });

describe('ticket 1864: what an account may be offered for', () => {
  it('1: an old reading with no reset time is not reported, whatever its figure', () => {
    const old = usage([{ id: 'five_hour', percent: 0, at: NOW - 25 * DAY }], { updatedAt: NOW - 25 * DAY });
    expect(limitView(old, NOW).windows).toEqual([]);
    expect(limitReadingExpired(old, NOW)).toBe(true);
    expect(limitReadingExpired(usage([{ id: 'five_hour', percent: 0, at: NOW }]), NOW)).toBe(false);
    expect(limitView(usage([{ id: 'five_hour', percent: 0, at: NOW }]), NOW).windows).toHaveLength(1);
  });

  it('1: signed out until a good reading arrives after that check', () => {
    const st = { state: 'not-signed-in', checkedAt: NOW };
    expect(accountSignedOut(st)).toBe(true);
    expect(accountSignedOut(st, usage([], { check: { at: NOW - 1, source: 'sdk-usage', basis: 'measured', ok: true } }))).toBe(true);
    expect(accountSignedOut(st, usage([], { check: { at: NOW + 1, source: 'chat-event', basis: 'measured', ok: true } }))).toBe(false);
    expect(accountSignedOut({ state: 'signed-in', checkedAt: NOW })).toBe(false);
  });

  it('6: a worker never moves to a signed-out or limit-reached account, and takes the one with most left', () => {
    const list = [acc('full', 97), acc('out', 0, { unusable: true }), acc('limit', undefined, { atLimit: true }), acc('unknown'), acc('some', 80), acc('room', 10)];
    expect(quotaGate(list, 'full')).toEqual({ ok: true, profileId: 'room', switchedFrom: 'full' });
    expect(workerPickOrder(list).map((a) => a.id)).toEqual(['room', 'some', 'unknown']);
    expect(quotaGate(list, 'out')).toEqual({ ok: true, profileId: 'room', switchedFrom: 'out' });
    expect(quotaGate(list, 'limit')).toEqual({ ok: true, profileId: 'room', switchedFrom: 'limit' });
    // Nothing to move to: a limit keeps the existing question; a signed-out account adds none.
    expect(quotaGate([acc('limit', undefined, { atLimit: true })], 'limit')).toMatchObject({ ok: false, reason: 'quota' });
    expect(quotaGate([acc('out', 0, { unusable: true })], 'out')).toEqual({ ok: true, profileId: 'out' });
  });

  it('8: DeepSeek is billed per token; a kind that varies is unknown unless something says', () => {
    expect(billedPerToken('dsh-default', false)).toBe(true);
    expect(billedPerToken('kimi-default', false)).toBeNull();
    expect(billedPerToken('opencode-default', false)).toBeNull();
    expect(billedPerToken('kimi-default', true)).toBe(true);
    expect(billedPerToken('claude-default', false, ['seven_day'])).toBe(false);
    expect(billedPerToken('claude-subscription', false)).toBe(false);
  });

  it('10: room again = a window that was reached now reads with room, and nothing else blocks', () => {
    const resetsAt = NOW + DAY;
    const full = usage([{ id: 'five_hour', percent: 100, status: 'rejected', statusAt: NOW - 10, at: NOW - 10, resetsAt }]);
    const free = usage([{ id: 'five_hour', percent: 0, at: NOW, resetsAt: resetsAt + DAY }]);
    expect(limitRoomAgain(full, free, NOW)).toBe(true);
    expect(limitRoomAgain(free, free, NOW)).toBe(false);
    expect(limitRoomAgain(full, usage([{ id: 'five_hour' }]), NOW)).toBe(false);
    expect(limitRoomAgain(full, usage([...free.windows, { id: 'seven_day', percent: 100, resetsAt }]), NOW)).toBe(false);
    expect(limitRoomAgain(undefined, free, NOW)).toBe(false);
  });
});
