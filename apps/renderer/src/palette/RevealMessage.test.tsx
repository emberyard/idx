import { screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Transcript } from '../chat/Transcript';
import type { Message } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const all: Message[] = Array.from({ length: 140 }, (_, i) => makeMessage({ id: `m${i}`, sessionId: 's1', role: 'user', ts: i + 1, parts: [{ type: 'text', text: `message number ${i}` }] }));
const g = globalThis as unknown as { CSS?: unknown; Highlight?: unknown };
const saved = { CSS: g.CSS, Highlight: g.Highlight, scroll: Element.prototype.scrollIntoView };
afterEach(() => { g.CSS = saved.CSS; g.Highlight = saved.Highlight; Element.prototype.scrollIntoView = saved.scroll; });

it('a ⌘K message hit loads history back to the message, scrolls to it and highlights it until the person moves (80 rows above the bottom)', async () => {
  const painted = new Map<string, unknown>();
  g.CSS = { highlights: { set: (n: string, h: unknown) => painted.set(n, h), delete: (n: string) => painted.delete(n) } };
  g.Highlight = class { constructor(...r: Range[]) { (this as unknown as { ranges: Range[] }).ranges = r; } };
  const scrolled: string[] = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this.textContent ?? ''); };
  const client = createFakeHost({
    'session.messages': (p) => {
      const before = p.beforeTs ?? Number.MAX_SAFE_INTEGER;
      const older = all.filter((m) => m.ts < before);
      return { messages: older.slice(-(p.limit ?? 60)), pendingPermissions: [] };
    },
    'session.search': () => [{ sessionId: 's1', projectId: 'p1', messageId: 'm59', role: 'user', ts: 60, snippet: 'message number 59', matchStart: 0, matchLength: 7, matches: [[0, 7]], cli: 'claude' }],
  });
  const { user, store } = renderWithIdx(<><CommandPalette /><Transcript sessionId="s1" /></>, { client, state: {
    paletteOpen: true, activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Long chat' }) },
  } });
  await waitFor(() => expect(store.getState().messages.s1).toHaveLength(60));
  expect(store.getState().messages.s1?.some((m) => m.id === 'm59')).toBe(false);
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'message');
  await user.click(await screen.findByRole('option', { name: /message number 59/ }));
  await waitFor(() => expect(store.getState().transcriptTarget).toMatchObject({ sessionId: 's1', messageId: 'm59' }));
  expect(store.getState().messages.s1?.some((m) => m.id === 'm59')).toBe(true);
  expect(client.calls.filter((c) => c.method === 'session.messages').map((c) => c.params)).toEqual([
    { sessionId: 's1', limit: 60 }, { sessionId: 's1', beforeTs: 81, beforeId: 'm80', limit: 500 },
  ]);
  await waitFor(() => expect(scrolled.at(-1)).toContain('message number 59'));
  const row = screen.getByText('message number 59').closest('[data-revealed]');
  expect(row).not.toBeNull();
  expect((painted.get('idx-find-current') as { ranges: Range[] }).ranges[0]!.toString()).toBe('message');
  // ticket 1933: the mark stays until the person scrolls, clicks or types.
  fireEvent.wheel(window);
  expect(painted.size).toBe(0);
  expect(document.querySelector('[data-revealed]')).toBeNull();
});
