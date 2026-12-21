import { describe, expect, it } from 'vitest';
import { makeMessage } from '../test/fixtures';
import { chatReach } from './limit';

describe('ticket 1858: a working chat is not blocked by an old limit notice', () => {
  const now = 1_000_000;
  const msgs = [makeMessage({ id: 'n', sessionId: 's', role: 'system', ts: now - 1000, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', limitStatus: 'rejected', tone: 'warning', accountId: 'a' }] })];
  it('reads as reached when idle, not while working', () => {
    expect(chatReach(undefined, msgs, now, null, 'a')).not.toBeNull();
    expect(chatReach(undefined, msgs, now, null, 'a', true)).toBeNull();
  });
});
