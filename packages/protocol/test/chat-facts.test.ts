import { describe, expect, it } from 'vitest';
import { attentionBadge, chatHealthLine, chatPhase, inboxCounts, inboxGroup, naturalCompare, storedTitle } from '../src/chat-facts.js';

describe('one chat reading', () => {
  it('files failed only as needs-you, queued only as working, and a failed result never as done', () => {
    expect(inboxGroup(chatPhase({ status: 'error', waitCause: 'error' }))).toBe('needs_you');
    expect(inboxGroup(chatPhase({ status: 'idle', outcome: 'failed' }))).toBe('needs_you');
    expect(inboxGroup(chatPhase({ status: 'idle', queued: true, outcome: 'done' }))).toBe('working');
    expect(inboxGroup(chatPhase({ status: 'working' }))).toBe('working');
    expect(inboxGroup(chatPhase({ status: 'needs_you', waitCause: 'permission' }))).toBe('needs_you');
    expect(inboxGroup(chatPhase({ status: 'done', outcome: 'done' }))).toBe('done');
    expect(inboxGroup(chatPhase({ status: 'idle' }))).toBe('quiet');
  });

  it('one badge number includes failed chats and names them in the title', () => {
    expect(attentionBadge(6, 1)).toEqual({ count: 6, label: '6 need you', title: '6 need you, 1 failed', allFailed: false });
    expect(attentionBadge(1, 0)).toEqual({ count: 1, label: '1 needs you', title: '1 needs you', allFailed: false });
    expect(attentionBadge(0, 0).count).toBe(0);
    expect(inboxCounts(6, 1, 1, 0)).toBe('6 need you, 1 failed · 1 working · 0 done today');
    expect(inboxCounts(0, 0, 1, 0)).toBe('Nothing needs you · 1 working · 0 done today');
  });

  it('the stored title is the title, and numbered names sort 01, 02, 10', () => {
    expect(storedTitle('Running now', 'New chat')).toBe('Running now');
    expect(storedTitle('  ', 'New chat')).toBe('New chat');
    const names = ['Sidebar chat 10', 'Sidebar chat 02', 'Sidebar chat 01', 'Still writing', 'Tool run'];
    expect([...names].sort(naturalCompare)).toEqual(['Sidebar chat 01', 'Sidebar chat 02', 'Sidebar chat 10', 'Still writing', 'Tool run']);
  });

  it('health and the process card do not share the word running', () => {
    expect(chatHealthLine({ live: 1, working: 1, total: 39 })).toBe('1 with a live process · 1 working · 39 total');
    expect(chatHealthLine({ live: 0, working: 1, total: 9 })).not.toMatch(/running/);
  });

  it('the counts line and badge take their words from the shared copy', () => {
    expect(inboxCounts(0, 0, 2, 3)).toBe('Nothing needs you · 2 working · 3 done today');
    expect(inboxCounts(3, 1, 0, 0)).toBe('3 need you, 1 failed · 0 working · 0 done today');
    expect(attentionBadge(2, 2).title).toBe('2 need you, 2 failed');
    // N9-96-06: only failures waiting reads as an error, not an approval.
    expect(attentionBadge(2, 2).allFailed).toBe(true);
    expect(attentionBadge(0, 0).allFailed).toBe(false);
  });
});
