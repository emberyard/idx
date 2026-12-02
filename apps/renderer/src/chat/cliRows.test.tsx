import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from '../sidebar/Sidebar';
import { DEFAULT_NAV } from '../store/nav';
import { buildTimeline, imageNames } from './timeline';
import { Transcript } from './Transcript';

// ticket 1571: this fixture holds chats idle for a long time; the tuck-away rule has its own tests (sidebar/tuckAway.test.tsx).
beforeEach(() => { usePrefs.getState().update({ tuckAwayDays: 0 }); });

/**
 * Rahul's v0.1.16 sandbox chat as v0.1.16 stored it (ids, roles, part shapes and order kept; words redacted): two
 * pasted screenshots, SessionStart hook lines, /compact twice (each read back as "Updated from terminal · 1 new message"
 * + a raw <local-command-stdout> row), and prompts sent back to back.
 */
const shot = (id: string) => `/data/screenshots/${id}.png`;
const S1 = shot('cc542bfe-d9cd-40cc-b1f7-47e6756211e3');
const S2 = shot('c56bdd0a-08c6-453c-9cca-250659c4c21d');
const sys = (id: string, ts: number, parts: Part[]) => makeMessage({ id, sessionId: 's1', role: 'system', parts, ts });
const user = (id: string, ts: number, parts: Part[]) => makeMessage({ id, sessionId: 's1', role: 'user', parts, ts });
const said = (id: string, ts: number, text: string) => makeMessage({ id, sessionId: 's1', role: 'assistant', parts: [textPart(text)], ts });
const usage = (n: number) => ({ type: 'usage', inputTokens: 56139, outputTokens: 288, durationMs: 5251, costUsd: 0.18, totalCostUsd: 0.18 * n, totalTokens: 57610 * n }) as Part;
const hook = (title: string, tone: 'info' | 'error', detail: string): Part => ({ type: 'notice', kind: 'hook', tone, title, detail });
const rahul: Message[] = [
  user('6bb9ebfd', 1, [textPart('can you see this'), { type: 'image', path: S1 }]),
  said('msg_1', 2, 'Yes, a screenshot.'),
  sys('turn:1', 3, [usage(1)]),
  user('4c0311c3', 4, [textPart('this?'), { type: 'image', path: S2 }]),
  said('msg_2', 5, 'Yes, another one.'),
  sys('turn:2', 6, [usage(2)]),
  sys('hook:a', 7, [hook('Late-night session (after midnight). Redacted.', 'info', 'SessionStart:startup\nLate-night session')]),
  sys('hook:b', 8, [hook('SessionStart hook error', 'error', 'SessionStart:resume\nHook output looks like a JSON object but is not valid JSON')]),
  user('085f984f', 9, [textPart('/compact')]),
  user('9f2db16c', 10, [textPart('next what can we do?')]),
  sys('hook:c', 11, [hook('SessionStart hook error', 'error', 'SessionStart:compact\nHook output looks like a JSON object')]),
  sys('hook:d', 12, [hook('# claude-mem status', 'info', 'SessionStart:compact\n# claude-mem status\n\nredacted')]),
  sys('compact:1', 13, [{ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 75831, postTokens: 13285 }]),
  sys('turn:3', 14, [usage(3)]),
  sys('synced:0f88f94a', 15, [{ type: 'synced', source: 'terminal', count: 1 }]),
  user('0f88f94a', 15, [textPart('<local-command-stdout>Compacted </local-command-stdout>')]),
  user('f3899a2a', 16, [textPart('what can we do?')]),
  said('msg_3', 17, 'Options.'),
  user('03b7fbad', 18, [textPart('wow')]),
  user('319b76fd', 19, [textPart('waht can do you')]),
  said('msg_4', 20, 'Quite a lot.'),
];
const ready = { status: 'ready' as const, error: null };
const state = (messages: Message[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', lastEventAt: Date.now(), projectId: 'p1', status: 'idle' }) }, messages: { s1: messages }, messagesLoad: { s1: ready },
});

describe('ticket 144/145: rows v0.1.16 stored for /compact read as the CLI meant them', () => {
  it('no raw <local-command-stdout>, no "Updated from terminal" for the CLI\'s own output', () => {
    const items = buildTimeline(rahul, false);
    expect(items.some((i) => i.kind === 'synced')).toBe(false);
    expect(items.some((i) => i.kind === 'user' && i.text.includes('<'))).toBe(false);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(rahul) });
    expect(document.body.textContent).not.toMatch(/local-command|Updated from terminal/);
    // IDX-735: ONE quiet row; the typed /compact and the SessionStart:compact hook lines are folded into it
    expect(screen.getByText('Chat was shortened to free space')).toBeInTheDocument();
    expect(items.filter((i) => i.kind === 'notice' && i.part.kind === 'compact')).toHaveLength(1);
    expect(items.some((i) => i.kind === 'user' && i.text === '/compact')).toBe(false);
    expect(items.some((i) => i.kind === 'notice' && i.part.kind === 'hook' && /SessionStart:compact/.test(i.part.detail ?? ''))).toBe(false);
  });
  it('a real terminal turn still shows its marker', () => {
    const extra = [...rahul, sys('synced:x', 30, [{ type: 'synced', source: 'terminal', count: 1 }]), user('x', 30, [textPart('from the terminal')])];
    expect(buildTimeline(extra, false).filter((i) => i.kind === 'synced')).toHaveLength(1);
  });
  it('other stored CLI rows: a command reads as typed, its output as a quiet line', () => {
    const items = buildTimeline([
      user('c', 1, [textPart('<command-name>/cost</command-name><command-message>cost</command-message><command-args></command-args>')]),
      user('o', 2, [textPart('<local-command-stdout>Total cost: $0.12</local-command-stdout>')]),
    ], false);
    expect(items[0]).toMatchObject({ kind: 'user', text: '/cost' });
    expect(items[1]).toMatchObject({ kind: 'notice', part: { kind: 'info', title: 'Total cost: $0.12' } });
    // ticket 1495: /model is one quiet line (its output), never the command bubble as well.
    const model = buildTimeline([
      user('c', 1, [textPart('<command-name>/model</command-name><command-message>model</command-message><command-args>opus</command-args>')]),
      user('o', 2, [textPart('<local-command-stdout>Set model to `Opus`</local-command-stdout>')]),
    ], false);
    expect(model).toHaveLength(1);
    expect(model[0]).toMatchObject({ kind: 'notice', part: { kind: 'info', title: 'Set model to Opus' } });
  });
});

describe('ticket 146: hook output is a quiet, collapsed notice', () => {
  it('a run of hook lines folds into one expandable row; titles lose markdown "#"; errors are muted', () => {
    const msgs = [user('u', 1, [textPart('go')]), sys('h1', 2, [hook('SessionStart hook error', 'error', 'SessionStart:compact\nbad json')]), sys('h2', 3, [hook('# claude-mem status', 'info', 'SessionStart:compact\n# claude-mem status')])];
    const { container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(msgs) });
    const group = container.querySelector('[data-hook-group]')!;
    expect(group).toHaveAttribute('data-hook-group', '2');
    const toggle = within(group as HTMLElement).getByRole('button', { name: 'SessionStart hooks · 1 message · SessionStart:compact reported a problem' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('[data-bubble]')?.textContent).toBe('go'); // never a bubble
    fireEvent.click(toggle);
    expect(within(group as HTMLElement).getByText('claude-mem status')).toBeInTheDocument();
    expect(group.querySelector('.text-error-foreground')).toBeNull();
  });
  it('the same parts keep the same row object (the row memo holds while a reply streams)', () => {
    const msgs = [sys('h1', 2, [hook('a', 'info', 'SessionStart:x\na')]), sys('h2', 3, [hook('b', 'info', 'SessionStart:x\nb')])];
    expect(buildTimeline(msgs, false)[0]).toBe(buildTimeline(msgs, false)[0]);
  });
});

describe('ticket 148: pasted images get a friendly name', () => {
  it('"Screenshot N" through the chat for generated names; a real file keeps its own', () => {
    const names = imageNames([...rahul, user('z', 40, [textPart('x'), { type: 'image', path: '/Users/me/Desktop/card-top.png' }])]);
    expect([names.get(S1), names.get(S2), names.get('/Users/me/Desktop/card-top.png')]).toEqual(['Screenshot 1', 'Screenshot 2', 'card-top.png']);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(rahul) });
    expect(screen.getByRole('button', { name: 'Preview Screenshot 1' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/cc542bfe/);
  });
});

describe('ticket 149: prompts sent back to back sit together', () => {
  it('consecutive user rows are marked so the second sits close to the first', () => {
    const { container } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(rahul) });
    expect(container.querySelectorAll('[data-user-row]').length).toBeGreaterThanOrEqual(5);
  });
});

describe('ticket 143: every sidebar sandbox row has its name; the add-row sits under its own header', () => {
  const projects = {
    a: makeProject({ id: 'a', name: 'proejct 1', kind: 'sandbox', quick: false, path: '/s/a' }),
    b: makeProject({ id: 'b', name: '   ', kind: 'sandbox', quick: false, path: '/s/b' }),
    c: makeProject({ id: 'c', name: 'chat-ab12cd', kind: 'sandbox', quick: false, path: '/s/c' }),
  };
  const sessions = {
    s1: makeSession({ id: 's1', lastEventAt: Date.now(), projectId: 'a', title: 'can you see this' }), s2: makeSession({ id: 's2', lastEventAt: Date.now(), projectId: 'a', title: 'hi' }),
    s3: makeSession({ id: 's3', lastEventAt: Date.now(), projectId: 'b', title: 'x' }), s4: makeSession({ id: 's4', lastEventAt: Date.now(), projectId: 'b', title: 'y' }),
    s5: makeSession({ id: 's5', lastEventAt: Date.now(), projectId: 'c', title: 'z' }), s6: makeSession({ id: 's6', lastEventAt: Date.now(), projectId: 'c', title: 'w' }),
  };
  it('migrated sandboxes (blank or generated names) read "Untitled sandbox"; each add-row names its sandbox', () => {
    const { container } = renderWithIdx(<Sidebar />, { state: {
      recentLoad: { status: 'ready', error: null }, projects, sessions, activeProjectId: null, windowProjectIds: ['a', 'b', 'c'], nav: { ...DEFAULT_NAV, expanded: ['a', 'b', 'c'] },
    } });
    const rows = [...container.querySelectorAll('[data-project-row]')];
    expect(rows).toHaveLength(3);
    for (const li of rows) {
      const label = li.querySelector('[data-project-open]')?.textContent ?? '';
      expect(label).toMatch(/proejct 1|Untitled sandbox/);
      // Ticket 1264: an open group's header has + again (on hover); it names its sandbox like the empty-project text row.
      const plus = li.querySelector('[data-row-new-chat]');
      if (plus) expect(plus.getAttribute('aria-label')).toMatch(/New chat in (proejct 1|Untitled sandbox)/);
    }
  });
  it('one row menu at a time: opening a second closes the first', () => {
    const { container } = renderWithIdx(<Sidebar />, { state: {
      recentLoad: { status: 'ready', error: null }, projects, sessions, activeProjectId: null, windowProjectIds: ['a', 'b', 'c'],
    } });
    const rows = [...container.querySelectorAll('[data-project-open]')];
    fireEvent.contextMenu(rows[0]!);
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    // A keyboard menu key on another row (no mousedown reaches the first menu).
    fireEvent.keyDown(rows[1]!, { key: 'ContextMenu' });
    expect(screen.getAllByRole('menu')).toHaveLength(1);
  });
});

describe('ticket 143: a copy of the sidebar keeps the names (rows are draggable only while pressed)', () => {
  it('no row is draggable at rest; pressing arms it, releasing disarms it; drag still starts', () => {
    const projects = { a: makeProject({ id: 'a', name: 'proejct 1', kind: 'sandbox', quick: false, path: '/s/a' }) };
    const sessions = { s1: makeSession({ id: 's1', projectId: 'a', title: 'can you see this', lastEventAt: Date.now() }) };
    const { container } = renderWithIdx(<Sidebar />, { state: { recentLoad: { status: 'ready', error: null }, projects, sessions, activeProjectId: null, windowProjectIds: ['a', 'b', 'c'], nav: { ...DEFAULT_NAV, expanded: ['a'] } } });
    expect(container.querySelectorAll('nav [draggable=true]')).toHaveLength(0);
    const row = container.querySelector('[data-project-open]') as HTMLElement;
    fireEvent.mouseDown(row, { button: 0 });
    expect(row.draggable).toBe(true);
    fireEvent.mouseUp(row);
    expect(row.draggable).toBe(false);
    const chat = container.querySelector('[data-chat-row] button') as HTMLElement;
    fireEvent.mouseDown(chat, { button: 0 });
    expect(chat.draggable).toBe(true);
    fireEvent.dragEnd(chat, { dataTransfer: { dropEffect: 'move' } });
    expect(chat.draggable).toBe(false);
  });
});
