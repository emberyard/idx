import { act, screen, waitFor, within } from '@testing-library/react';
import { PALETTE_VIEW } from '@idx/protocol/config-settings-search';
import { afterEach, describe, expect, it } from 'vitest';
import { RECALL } from '#config';
import type { RecallHit, RecallRead } from '../host/rpc';
import { pastChatCount, pastChatLine, toolSummary, toolTitle } from '../chat/toolSteps';
import { CommandPalette } from '../palette/CommandPalette';
import { PastChatsIndexRow } from '../settings/RecallIndexRow';
import { PastChatsToolsCard } from '../settings/RecallToolsRow';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { closePastChat, openPastChat, quoteExcerpt, shortDate, usePastChat, wordMarks } from './pastChat';
import { PastChatViewer } from './PastChatViewer';

/** ticket 920: Past chats in ⌘K, the read-only reader, the draft-only hand-off, the tool step line and the two Settings switches. */
afterEach(() => { closePastChat(); });

const NOW = Date.now();
const state = {
  paletteOpen: true,
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx', path: '/work/idx' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Release checklist', lastEventAt: NOW }), s2: makeSession({ id: 's2', projectId: 'p1', title: 'Older chat', lastEventAt: NOW - 1000 }) },
  activeSessionByProject: { p1: 's1' },
};
const hit = (over: Partial<RecallHit> = {}): RecallHit => ({
  id: '7', cli: 'grok', nativeId: 'k-1', title: 'GPU job status', folder: '/work/video-rating', startedAt: NOW - 86_400_000, updatedAt: NOW - 86_400_000, agent: false,
  seq: 2, role: 'user', snippet: 'status check on the character swap GPU job', matches: [[0, 6]], hits: 3, ts: 0, repeats: [{ id: '8', updatedAt: 1 }, { id: '9', updatedAt: 1 }], ...over,
});
const read = (over: Partial<RecallRead> = {}): RecallRead => ({
  id: '7', cli: 'grok', nativeId: 'k-1', title: 'GPU job status', folder: '/work/video-rating', startedAt: NOW, updatedAt: NOW, agent: false, total: 5, cut: false,
  messages: [{ seq: 1, role: 'assistant', text: 'Job started on the L40S.', ts: 0 }, { seq: 2, role: 'user', text: 'status check on the character swap GPU job', ts: 0 }, { seq: 3, role: 'assistant', text: 'Job 104 is at 80%.', ts: 0 }],
  ...over,
});

describe('⌘K Past chats', () => {
  it('one row per chat: snippet marked, CLI, title, folder, date and the repeats folded into it', async () => {
    const client = createFakeHost({ 'recall.search': () => [hit()] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'character swap');
    const group = await screen.findByRole('group', { name: PALETTE_VIEW.copy.kinds.elsewhere });
    const row = within(group).getByRole('option', { name: /character swap GPU job/ });
    expect(row.querySelector('mark')?.textContent).toBe('status');
    for (const t of ['Grok', 'GPU job status', 'video-rating', shortDate(NOW - 86_400_000), RECALL.copy.repeats(2)]) expect(row).toHaveTextContent(t);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'recall.search')?.params).toMatchObject({ query: 'character swap' }));
  });

  it('cli: and in: narrow the search; agent work says so', async () => {
    const client = createFakeHost({ 'recall.search': () => [hit({ cli: 'codex', agent: true })] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'swap cli:codex in:video');
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'recall.search').at(-1)?.params).toEqual({ query: 'swap', limit: 8, cli: 'codex', folder: 'video' }));
    expect(await screen.findByRole('option', { name: /character swap/ })).toHaveTextContent(`Codex · ${RECALL.copy.agentTag}`);
  });

  it('Enter opens the reader at the message; a chat held here opens that chat at the message instead', async () => {
    const client = createFakeHost({ 'recall.search': () => [hit()] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'character swap');
    await user.click(await screen.findByRole('option', { name: /character swap/ }));
    expect(usePastChat.getState().open).toEqual({ id: '7', seq: 2, query: 'character swap' });
  });

  it('a held chat jumps to its message here', async () => {
    const client = createFakeHost({ 'recall.search': () => [hit({ held: { sessionId: 's2', projectId: 'p1', messageId: 'm5' }, ts: 5 })] });
    const { user, store } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'character swap');
    await user.click(await screen.findByRole('option', { name: /character swap/ }));
    expect(usePastChat.getState().open).toBeNull();
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s2'));
  });
});

describe('the past-chat reader', () => {
  it('shows the messages, marks the words, picks the hit; quoting puts a sourced draft in the chosen chat and sends nothing', async () => {
    const client = createFakeHost({ 'recall.read': () => read() });
    const { user, store } = renderWithIdx(<PastChatViewer />, { state, client });
    act(() => openPastChat('7', 2, 'character swap'));
    const dialog = await screen.findByRole('dialog', { name: 'GPU job status' });
    expect(dialog).toHaveTextContent(RECALL.copy.viewerReadOnly);
    expect(dialog).toHaveTextContent('Grok');
    const hitRow = within(dialog).getByRole('button', { name: /character swap GPU job/ });
    expect(hitRow).toHaveAttribute('aria-pressed', 'true');
    expect([...hitRow.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['character', 'swap']);
    // Arrow keys move the picked message; a click picks one too.
    hitRow.focus();
    await user.keyboard('{ArrowUp}');
    expect(within(dialog).getByRole('button', { name: /Job started/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(dialog).getByRole('button', { name: /Job 104/ }));
    await user.click(within(dialog).getByRole('button', { name: RECALL.copy.quoteInto }));
    expect(await screen.findByRole('menuitem', { name: /Release checklist/ })).toHaveTextContent(RECALL.copy.inFront);
    await user.click(await screen.findByRole('menuitem', { name: /Older chat/ }));
    const put = store.getState().composerPut;
    expect(put?.key).toBe('s2');
    expect(put?.text).toBe(quoteExcerpt('Job 104 is at 80%.', `Grok · video-rating · ${shortDate(NOW)}`, 'GPU job status'));
    expect(put?.text).toContain('> Job 104 is at 80%.');
    expect(client.calls.some((c) => /send|create/.test(c.method))).toBe(false);
    expect(usePastChat.getState().open).toBeNull();
  });

  it('Open as a chat here: the chat that holds it, or the project\'s Started elsewhere list; neither for Codex outside a project', async () => {
    const client = createFakeHost({ 'recall.read': () => read({ heldBy: { sessionId: 's2', projectId: 'p1' } }) });
    const { user, store } = renderWithIdx(<PastChatViewer />, { state, client });
    act(() => openPastChat('7', 2));
    await user.click(await screen.findByRole('button', { name: RECALL.copy.openHere }));
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s2'));
    closePastChat();
    client.handlers['recall.read'] = () => read({ cli: 'codex', projectId: undefined });
    act(() => openPastChat('7', 2));
    await screen.findByRole('dialog', { name: 'GPU job status' });
    expect(screen.queryByRole('button', { name: RECALL.copy.openHere })).toBeNull();
  });

  it('says so when the chat is gone', async () => {
    const client = createFakeHost({ 'recall.read': () => { throw new Error('past chat 7 not found'); } });
    renderWithIdx(<PastChatViewer />, { state, client });
    act(() => openPastChat('7', 2));
    expect(await screen.findByText(RECALL.copy.viewerGone)).toBeInTheDocument();
  });
});

describe('pure helpers', () => {
  it('word marks merge overlaps; the excerpt quotes every line', () => {
    expect(wordMarks('Swap the swapper', ['swap'])).toEqual([[0, 4], [9, 4]]);
    expect(wordMarks('a a a a', ['a'], 2)).toEqual([]); // one-letter words are never marked
    expect(wordMarks('ab ab ab ab', ['ab'], 2)).toEqual([[0, 2], [3, 2]]);
    expect(quoteExcerpt('a\n\nb', 'Grok · x · 1 Sep', 'T')).toBe(`${RECALL.copy.quotedHeader('Grok · x · 1 Sep, "T"')}\n> a\n>\n> b\n`);
  });

  it('a past-chat step is one plain line: what was searched, or which chat was read and from where', () => {
    expect(toolTitle('mcp__past-chats__search_chats')).toBe(RECALL.copy.stepTitle);
    expect(toolSummary('mcp__past-chats__search_chats', { query: 'rotis' })).toBe(RECALL.copy.stepSearched('rotis'));
    expect(pastChatLine('mcp__past-chats__read_chat', { id: '3' }, JSON.stringify({ title: 'Lunch', source: 'Claude Code · fitness · 2026-09-03' }))).toBe('Read "Lunch" · Claude Code · fitness · 2026-09-03');
    expect(pastChatLine('mcp__idx__idx_chats_read', { id: '3' }, null)).toBe(RECALL.copy.stepRead('3'));
    expect(pastChatCount(JSON.stringify({ results: [{}, {}] }))).toBe('2 chats');
    expect(toolTitle('mcp__other__search_chats')).toBe('other · search_chats');
  });
});

describe('Settings: the two switches, with Reset to default', () => {
  it('Data: index switch, state line, Reset when off', async () => {
    let s = { sandboxCleanupDays: 0 } as Record<string, unknown>;
    const client = createFakeHost({
      'settings.get': () => s as never, 'settings.set': (p) => { s = { ...s, ...p }; return s as never; },
      'settings.reset': (p: { keys: string[] }) => { s = Object.fromEntries(Object.entries(s).filter(([k]) => !p.keys.includes(k))); return s as never; },
      'recall.status': () => ({ enabled: true, state: 'ready', chats: 2908, messages: 37000, bytes: 67 << 20, lastPassAt: 1, unreadable: [{ cli: 'cursor', reason: 'x' }] }),
    });
    const { user } = renderWithIdx(<PastChatsIndexRow />, { client });
    expect(await screen.findByText(/2,908 chats searchable · Can't read cursor history/)).toBeInTheDocument();
    const sw = screen.getByRole('switch', { name: RECALL.copy.settingIndex });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    expect(screen.queryByTestId('setting-reset')).toBeNull();
    await user.click(sw);
    expect(s.recallIndex).toBe(false);
    await user.click(await screen.findByTestId('setting-reset'));
    await waitFor(() => expect(s.recallIndex).not.toBe(false)); // reset removes the stored value: the default (on) reads again
  });

  it('Connections: the tools switch (default on) and its reset', async () => {
    let s = { sandboxCleanupDays: 0 } as Record<string, unknown>;
    const client = createFakeHost({ 'settings.get': () => s as never, 'settings.set': (p) => { s = { ...s, ...p }; return s as never; }, 'settings.reset': (p) => { s = { ...s }; for (const k of p.keys) delete s[k]; return s as never; } });
    const { user } = renderWithIdx(<PastChatsToolsCard />, { client });
    const sw = await screen.findByRole('switch', { name: RECALL.copy.settingTools });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    await user.click(sw);
    expect(s.recallTools).toBe(false);
    // ticket 1165: the row's reset slot replaces the old Reset button (it asks the host to reset the key)
    await user.click(await screen.findByRole('button', { name: `Reset to default: ${RECALL.copy.settingTools}` }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'settings.reset')?.params).toEqual({ keys: ['recallTools'] }));
    expect(s.recallTools).toBeUndefined();
  });
});
