import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_CHATS } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { EmptyChatsOffer, emptyPrefilter, isEmptyRecap } from './EmptyChats';
import { setItemShown } from './layout';
import { useToasts } from '../ui/Toast';

/** ticket 1496 (H3): chats with nothing in them are offered for Archive in one quiet line; nothing is archived until the click, and Undo puts them back. */
const DAY = 86_400_000;
const now = Date.now();
const recap = (o: Partial<ChatRecap> = {}): ChatRecap => ({
  sessionId: 's', kind: 'claude', firstAsks: ['hi'], lastAsks: ['hi'], lastReply: 'Hello! What can I do?', files: { count: 0, add: 0, del: 0, paths: [] },
  ticket: null, pr: null, contextTokens: null, compacted: false, transcriptPath: null, messageCount: 2, ...o,
});
const old = (id: string, o: Parameters<typeof makeSession>[0] = {}) => makeSession({ id, projectId: 'q1', title: 'Hi', preview: 'hi', createdAt: now - 3 * DAY, lastActivityAt: now - 3 * DAY, ...o });

afterEach(() => usePrefs.getState().update({ sidebarItems: {} }));

describe('ticket 1496 H3 rules', () => {
  const facts = (sessions: ReturnType<typeof makeSession>[]) => ({ sessions, blocked: new Set<string>(), front: new Set<string>(), snoozed: new Set<string>(), listedProject: () => true, now });
  it('keeps only quiet, idle, unpinned chats with a short first message and no files changed', () => {
    const picks = emptyPrefilter(facts([
      old('a'), old('fresh', { lastActivityAt: now - 3_600_000 }), old('pinned', { pinned: true }), old('working', { status: 'working' }),
      old('long', { preview: 'Please refactor the session store so the sidebar reads one list' }), old('files', { labels: { did: { files: 2, add: 10, del: 1 } } }),
    ]));
    expect(picks.map((x) => x.id)).toEqual(['a']);
  });
  it('the recap decides: at most 2 short asks, a short reply, no files', () => {
    expect(isEmptyRecap(recap())).toBe(true);
    expect(isEmptyRecap(recap({ firstAsks: ['hi', 'hi??'] }))).toBe(true);
    expect(isEmptyRecap(recap({ firstAsks: ['hi', 'hi??', 'ok'] }))).toBe(false);
    expect(isEmptyRecap(recap({ firstAsks: ['What is the best way to shard the build across machines?'] }))).toBe(false);
    expect(isEmptyRecap(recap({ files: { count: 1, add: 1, del: 0, paths: ['a.ts'] } }))).toBe(false);
    expect(isEmptyRecap(recap({ lastReply: 'x'.repeat(EMPTY_CHATS.replyChars + 1) }))).toBe(false);
    expect(isEmptyRecap(recap({ firstAsks: [], lastReply: null }))).toBe(true);
  });
});

describe('ticket 1496 H3 the offer line', () => {
  const state = () => ({
    projects: { q1: makeProject({ id: 'q1', kind: 'sandbox', quick: true }) },
    sessions: { a: old('a'), b: old('b', { title: 'hi??', preview: 'hi??' }), c: old('c', { title: 'Real work', preview: 'fix it' }) },
  });
  const host = () => createFakeHost({
    'session.recap': ({ id }) => (id === 'c' ? recap({ files: { count: 3, add: 40, del: 2, paths: [] } }) : recap()),
    'session.archive': () => ({}) as never,
    'session.unarchive': () => ({}) as never,
  });

  it('offers the empty chats, archives exactly those on the click, and Undo restores them', async () => {
    const client = host();
    renderWithIdx(<EmptyChatsOffer />, { client, state: state() });
    const line = await screen.findByTestId('empty-chats-offer');
    expect(line).toHaveAttribute('data-count', '2');
    expect(line).toHaveTextContent(EMPTY_CHATS.copy.line(2));
    // Nothing archived before the click.
    expect(client.calls.filter((c) => c.method === 'session.archive')).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByTestId('empty-chats-archive')); });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.archive').map((c) => (c.params as { sessionId: string }).sessionId).sort()).toEqual(['a', 'b']));
    // The toast says what happened and its Undo puts both back.
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === EMPTY_CHATS.copy.done(2))).toBe(true));
    const t = useToasts.getState().items.find((x) => x.title === EMPTY_CHATS.copy.done(2))!;
    await act(async () => { t.action!.onClick(); });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.unarchive').map((c) => (c.params as { sessionId: string }).sessionId).sort()).toEqual(['a', 'b']));
  });

  it('a narrow sidebar: every box between the line and its count text can shrink, and Archive never does (it stays inside)', async () => {
    renderWithIdx(<EmptyChatsOffer />, { client: host(), state: state() });
    const line = await screen.findByTestId('empty-chats-offer');
    const text = screen.getByTestId('empty-chats-line');
    for (let el: HTMLElement | null = text; el && el !== line; el = el.parentElement) expect(el.className, el.outerHTML.slice(0, 80)).toMatch(/\bmin-w-0\b/);
    expect(screen.getByTestId('empty-chats-archive').className).toMatch(/\bshrink-0\b/);
  });

  it('shows nothing when Settings turns the offer off', async () => {
    setItemShown('emptyChats', false);
    const client = host();
    renderWithIdx(<EmptyChatsOffer />, { client, state: state() });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('empty-chats-offer')).toBeNull();
    expect(client.calls.filter((c) => c.method === 'session.recap')).toHaveLength(0);
  });
});
