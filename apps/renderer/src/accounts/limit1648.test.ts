import { describe, expect, it } from 'vitest';
import type { AccountUsage, Message } from '../host/rpc';
import { makeMessage } from '../test/fixtures';
import { accountReaches } from '../composer/switcher/switcherModel';
import { chatReach } from './limit';

/** ticket 1648: a chat's limit notice marks only the account it was written for, and an account's own newer reading wins over it. */
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.UTC(2026, 11, 4, 19, 31); // 01:01 IST
const resetB = now + 2.5 * HOUR; // the other account's weekly reset
const notice = (extra: { accountId?: string } = {}): Message => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: now - 20 * 60_000, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error', resetsAt: resetB, ...extra }] });
// Account A's own reading: this week 69%, resets in 3 days; the reading is newer than the notice.
const readingA: AccountUsage = {
  accountId: 'a', updatedAt: now - 5 * 60_000,
  check: { at: now - 5 * 60_000, source: 'sdk-usage', basis: 'measured', ok: true },
  windows: [{ id: 'seven_day', percent: 69, resetsAt: now + 3 * DAY, at: now - 5 * 60_000 }],
};

describe('ticket 1648: whose limit a notice is', () => {
  it('a notice written for account B marks B, not the chat\'s current account A', () => {
    const msgs = [notice({ accountId: 'b' })];
    expect(chatReach(undefined, msgs, now, null, 'a')).toBeNull();
    expect(chatReach(undefined, msgs, now, null, 'b')).toMatchObject({ resetsAt: resetB });
    const reaches = accountReaches([{ id: 'a' }, { id: 'b' }], {}, [{ id: 's1', profileId: 'a', messages: msgs }], now, 's1');
    // The chat runs on A, but the notice says B: nothing is read for A. (B has no chat of its own here, so it is not marked from this chat.)
    expect(reaches.a).toBeNull();
  });

  it('a stored notice with no account does not mark A when A\'s newer reading says not reached', () => {
    const msgs = [notice()];
    expect(chatReach(readingA, msgs, now, null, 'a')).toBeNull();
    expect(accountReaches([{ id: 'a' }], { a: readingA }, [{ id: 's1', profileId: 'a', messages: msgs }], now, 's1').a).toBeNull();
  });

  it('a notice whose reset matches no window of A\'s reading does not mark A, even when the reading is older than the notice', () => {
    const older: AccountUsage = { ...readingA, updatedAt: now - 3 * HOUR, check: { at: now - 3 * HOUR, source: 'chat-event', basis: 'measured', ok: true } };
    expect(chatReach(older, [notice()], now, null, 'a')).toBeNull();
  });

  it('a real limit still marks the account: the notice\'s reset is a window of its own reading', () => {
    const own: AccountUsage = { accountId: 'a', updatedAt: now - 3 * HOUR, windows: [{ id: 'seven_day', percent: 40, resetsAt: resetB + 60_000 }] };
    expect(chatReach(own, [notice({ accountId: 'a' })], now, null, 'a')).toMatchObject({ resetsAt: resetB });
  });
});
