import { describe, expect, it } from 'vitest';
import { LISTS } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { chatPreview, chatSecondary, compactTime, distinctChatLabel } from './chatTitles';

const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo, d, h, mi).getTime();
const NOW = at(2026, 9, 13, 10, 0); // Tue 13 Oct 2026 10:00 local

describe('ticket 76 chat titles', () => {
  it('compactTime: today, yesterday, this week, this year, older', () => {
    expect(compactTime(at(2026, 9, 13, 8, 1), NOW)).toBe('Today 08:01');
    expect(compactTime(at(2026, 9, 12, 22, 10), NOW)).toBe('Yesterday 22:10');
    expect(compactTime(at(2026, 9, 9, 14, 20), NOW)).toBe('Fri 14:20');
    expect(compactTime(at(2026, 9, 1, 9, 0), NOW)).toBe('1 Oct');
    expect(compactTime(at(2025, 9, 12, 9, 0), NOW)).toBe('12 Oct 2025');
  });

  it('chatPreview: stored preview first, else the first user message, collapsed and cut', () => {
    expect(chatPreview({ preview: '  fix   the\nbug ' })).toBe('fix the bug');
    const messages = [
      makeMessage({ id: 'a', role: 'assistant', parts: [{ type: 'text', text: 'hello' }] }),
      makeMessage({ id: 'u', role: 'user', parts: [{ type: 'text', text: `why ${'x '.repeat(200)}` }] }),
    ];
    const p = chatPreview({}, messages);
    expect(p.startsWith('why x')).toBe(true);
    expect(p.length).toBeLessThanOrEqual(LISTS.previewChars);
    expect(chatPreview({})).toBe('');
  });

  it('distinctChatLabel: only same-titled rows get a secondary; unique previews win, else time', () => {
    const rows = [
      { id: 'a', title: 'hi', preview: 'hi', lastEventAt: at(2026, 9, 13, 8, 1) },
      { id: 'b', title: 'hi', preview: 'hi', lastEventAt: at(2026, 9, 12, 9, 5) },
      { id: 'c', title: 'hi', preview: 'hi there, fix the deploy script please', lastEventAt: at(2026, 9, 1, 9, 0) },
      { id: 'd', title: 'Deploy notes', lastEventAt: NOW },
    ];
    const m = distinctChatLabel(rows, NOW);
    expect(m.get('a')).toBe('Today 08:01');
    expect(m.get('b')).toBe('Yesterday 09:05');
    expect(m.get('c')).toBe('hi there, fix the deploy script please');
    expect(m.has('d')).toBe(false);
  });

  it('distinctChatLabel: titles match case- and punctuation-insensitively; default titles group as "New chat"', () => {
    const m = distinctChatLabel([
      { id: 'a', title: 'Hi!', lastEventAt: NOW }, { id: 'b', title: 'hi', lastEventAt: NOW },
      { id: 'c', title: '', lastEventAt: NOW }, { id: 'd', title: 'New session', lastEventAt: NOW },
    ], NOW);
    expect([...m.keys()].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('chatSecondary: a preview that adds something, else the time', () => {
    expect(chatSecondary({ id: 'a', title: 'hi', preview: 'hi', lastEventAt: at(2026, 9, 13, 8, 1) }, NOW)).toBe('Today 08:01');
    expect(chatSecondary({ id: 'a', title: 'hi', preview: 'refactor the login page', lastEventAt: NOW }, NOW)).toBe('refactor the login page');
  });

  it('scales: 500 chats titled "hi" all get a label in one pass', () => {
    const rows = Array.from({ length: 500 }, (_, i) => makeSession({ id: `s${i}`, title: 'hi', lastEventAt: NOW - i * 60_000 }));
    expect(distinctChatLabel(rows, NOW).size).toBe(500);
  });
});
