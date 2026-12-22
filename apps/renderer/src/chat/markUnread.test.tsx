import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTENTION, CHAT_ACTIONS } from '#config';
import { useMarkSeen } from '../app/useMarkSeen';
import { createIdxStore } from '../store/store';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { menuModel, findMenuEntry } from '../ui/menuModel';
import { buildChatActions, chatFacts, type ChatActionOps } from './chatActions';
import { buildChatMenu } from './chatMenu';

/** ticket 1879: Mark unread, in every chat menu; dimmed with the reason while the chat works or waits; it stays until the chat is opened next. */

const R = CHAT_ACTIONS.reasons;
const ops = { rename: () => {}, pin: () => {}, fork: () => {}, retry: () => {}, rewind: () => {}, stop: () => {}, archive: () => {}, popOut: () => {}, dockBack: () => {}, showTerminal: () => {}, showChat: () => {}, markUnread: () => {} } as ChatActionOps;
const storeWith = (status: 'idle' | 'working' | 'needs_you', attention: unknown[] = []) => createIdxStore('w1', {
  activeProjectId: 'p1', view: 'chat', projects: { p1: makeProject({ id: 'p1' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  activeSessionByProject: { p1: 's1' }, attention: attention as never,
});
const row = (status: 'idle' | 'working' | 'needs_you', attention: unknown[] = [], surface: 'header' | 'sidebar' | 'menubar' | 'palette' = 'header') =>
  buildChatActions(surface, chatFacts(storeWith(status, attention).getState(), 's1', { inFront: false, resume: null })!, ops).find((a) => a.id === 'markUnread')!;

describe('Mark unread action', () => {
  it('is on every surface', () => {
    for (const s of ['header', 'sidebar', 'menubar', 'palette'] as const) expect(row('idle', [], s)).toMatchObject({ label: 'Mark unread', disabled: false });
  });
  it('is dimmed with the reason while the chat works, waits, or is already unread', () => {
    expect(row('working')).toMatchObject({ disabled: true, reason: R.turnRunning });
    expect(row('needs_you', [{ sessionId: 's1', projectId: 'p1', kind: 'question', since: 1 }])).toMatchObject({ disabled: true, reason: R.waitingOnYou });
    expect(row('idle', [{ sessionId: 's1', projectId: 'p1', kind: 'done', since: 1 }])).toMatchObject({ disabled: true, reason: R.alreadyUnread });
  });
  it('the short row menu keeps the dimmed row while the chat works, so the reason can be read', () => {
    const acts = buildChatActions('sidebar', chatFacts(storeWith('working').getState(), 's1', { inFront: false, resume: null })!, ops);
    const menu = menuModel(buildChatMenu(acts, { inFront: false, surface: 'sidebar', allActions: () => {} }));
    expect(findMenuEntry(menu, 'markUnread')).toMatchObject({ disabled: true, tooltip: R.turnRunning });
  });
});

function Seen() { useMarkSeen(); return null; }
const done = (marked: boolean) => [{ sessionId: 's1', projectId: 'p1', kind: 'done' as const, since: 1, ...(marked ? { marked: true } : {}) }];

describe('a chat marked unread', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const dismissed = (calls: { method: string }[]) => calls.filter((c) => c.method === 'attention.dismiss').length;
  it('stays unread while it stays in front, and is read the next time it is opened', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.useFakeTimers();
    const store = storeWith('idle');
    const { client } = renderWithIdx(<Seen />, { store });
    const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(ATTENTION.seenAfterMs + 10); });
    act(() => store.setState({ attention: done(true) }));
    await wait();
    expect(dismissed(client.calls)).toBe(0);
    act(() => store.setState({ view: 'home' }));
    act(() => store.setState({ view: 'chat' }));
    await wait();
    expect(dismissed(client.calls)).toBe(1);
  });
});
