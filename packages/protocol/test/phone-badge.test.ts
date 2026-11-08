import { describe, expect, it } from 'vitest';
import { phoneBadgeCount } from '../src/phone-badge.js';

describe('phone badge', () => {
  const row = (over: Partial<Parameters<typeof phoneBadgeCount>[0][number]> = {}) => ({
    sessionId: 'a', kind: 'permission', archived: false, sessionKind: 'chat', snoozed: false, ...over,
  });

  it('counts a chat that needs you and an unread reply, and skips archived, shell, and snoozed replies', () => {
    expect(phoneBadgeCount([
      row(),
      row({ sessionId: 'b', kind: 'done' }),
      row({ sessionId: 'c', kind: 'done', snoozed: true }),
      row({ sessionId: 'd', kind: 'permission', archived: true }),
      row({ sessionId: 'e', kind: 'done', sessionKind: 'shell' }),
    ])).toBe(2);
  });
});
