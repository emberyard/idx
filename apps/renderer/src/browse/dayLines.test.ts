import { describe, expect, it } from 'vitest';
import { ALL_CHATS } from '#config';
import type { AllChatItem } from './allChats';
import { dayLines, groupOf } from './dayLines';

const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m, d, h).getTime();
const now = at(2026, 11, 16, 15);
const item = (id: string, lastAt: number): AllChatItem => ({ id, kind: 'app', quick: false, title: id, summary: '', projectName: 'p', lastAt, pinned: false, working: false, waiting: false, agent: null });

describe('ticket 1790 All chats groups by last activity', () => {
  it('puts a chat in Today, Yesterday, This week or Older by the local calendar day', () => {
    expect(groupOf(at(2026, 11, 16, 0), now)).toBe('today');
    expect(groupOf(at(2026, 11, 15, 23), now)).toBe('yesterday');
    expect(groupOf(at(2026, 11, 14, 9), now)).toBe('week');
    expect(groupOf(at(2026, 11, 10, 9), now)).toBe('week');
    expect(groupOf(at(2026, 11, 9, 23), now)).toBe('older');
  });
  it('lays headings in order, leaves out an empty group and counts each', () => {
    const lines = dayLines([item('a', now), item('b', now - 1000), item('c', at(2026, 11, 12)), item('d', at(2026, 10, 1))], now);
    expect(lines.map((l) => (l.t === 'group' ? `#${l.id}:${l.count}` : l.id))).toEqual(['#group:today:2', 'a', 'b', '#group:week:1', 'c', '#group:older:1', 'd']);
    expect(ALL_CHATS.groups).toEqual(['today', 'yesterday', 'week', 'older']);
  });
});
