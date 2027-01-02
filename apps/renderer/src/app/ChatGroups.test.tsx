import { GROUPS, PANES } from '#config';
import { APPROVALS } from '#config';
import { act, fireEvent, within } from '@testing-library/react';
import { createActions } from '../store/actions';
import { createFakeHost } from '../test/fakeHost';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPending } from '../approval/pending';
import { usePaneStore } from '../panes/paneStore';
import { makePermission, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { PaneViewsContext } from '../panes/paneViews';
import { installResizeObserver } from '../test/resizeObserver';
import { ChatColumns } from './ChatColumns';

/**
 * ticket 1273: the main area is a row of chat groups (chat + its own panes). Keys and answers go to the focused group only; each group
 * lights its own pane buttons; a chat already on the row is focused, never added twice.
 */
let ro: ReturnType<typeof installResizeObserver>;
beforeEach(() => { ro = installResizeObserver(); usePaneStore.setState({ byChat: {}, hidden: {} }); mockMatchMedia(() => true); });
afterEach(() => { ro.restore(); vi.useRealTimers(); resetPending(); });

const two = (extra: Record<string, unknown> = {}) => ({
  boot: { status: 'ready' as const, error: null }, view: 'chat' as const,
  activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1' }) },
  profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
  sessions: { a: makeSession({ id: 'a', projectId: 'p1', title: 'Chat A' }), b: makeSession({ id: 'b', projectId: 'p1', title: 'Chat B' }) },
  activeSessionByProject: { p1: 'a' },
  columns: { p1: { slots: ['a', 'b'], focus: 0 } },
  ...extra,
});
const decisions = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { sessionId?: string; id?: string }));

describe('chat groups', () => {
  it('an approval key answers the focused group only, never the other group by accident', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const pa = makePermission({ id: 'pa', sessionId: 'a', tool: 'Bash', input: { command: 'pnpm build' } });
    const pb = makePermission({ id: 'pb', sessionId: 'b', tool: 'Bash', input: { command: 'pnpm build' } });
    // The host still holds both requests when a chat's messages are read, as the real one does.
    const host = createFakeHost({ 'session.messages': (p) => ({ messages: [], pendingPermissions: [p.sessionId === 'a' ? pa : pb] }) });
    const { client, store } = renderWithIdx(<ChatColumns />, { client: host, state: two({ permissions: { a: [pa], b: [pb] } }) });
    ro.resizeAll(2000);
    vi.setSystemTime(Date.now() + APPROVALS.armMs + 1);
    expect(document.querySelectorAll('[data-chat-column]')).toHaveLength(2);
    // Both cards are on screen, each in its own group.
    expect(within(document.querySelector('[data-chat-column="1"]') as HTMLElement).getAllByRole('group', { name: 'Permission request' }).length).toBeGreaterThan(0);
    (document.activeElement as HTMLElement | null)?.blur();
    // ticket 1949: a card that has just taken its place above the message box answers no key for APPROVALS.armMs (a real timer).
    fireEvent.keyDown(window, { key: '3' });
    expect(decisions(client.calls)).toHaveLength(0);
    await act(async () => {});
    await act(async () => { await new Promise((r) => setTimeout(r, APPROVALS.armMs + 50)); });
    vi.setSystemTime(Date.now() + APPROVALS.armMs + 1);
    (document.activeElement as HTMLElement | null)?.blur(); // the message box took the keyboard while it loaded
    fireEvent.keyDown(window, { key: '3' });
    const answered = decisions(client.calls);
    expect(answered).toHaveLength(1);
    expect(JSON.stringify(answered[0])).toContain('pa');
    expect(JSON.stringify(answered[0])).not.toContain('pb');
    expect(store.getState().columns.p1?.focus).toBe(0);
  });

  it('IDX-1487: the divider sits inside its column (the column sheet clips overflow), so all of it can be grabbed', () => {
    renderWithIdx(<ChatColumns />, { state: two({ permissions: {} }) });
    ro.resizeAll(2000);
    const handle = document.querySelector('[role=separator][aria-label^="Resize chats 1 and 2"]') as HTMLElement;
    expect(handle.closest('[data-chat-column="0"]')).not.toBeNull();
    const c = handle.className.split(/\s+/);
    expect(c).toContain('right-0');
    expect(c.some((x) => x.includes('translate-x'))).toBe(false);
  });

  it('each group shows its own panes and lights only its own pane buttons; the window panel steps aside', () => {
    usePaneStore.setState({ byChat: {
      'chat:a': { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['files'], active: 'files' }] }] },
      'chat:b': { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['files'], active: 'files' }] }] },
    }, filesViews: { 'chat:b': 'changes' }, hidden: {} });
    const views = { diff: <p>diff of the chat</p>, files: <p>files of the chat</p>, info: <p>info</p> };
    renderWithIdx(<PaneViewsContext.Provider value={() => views}><ChatColumns /></PaneViewsContext.Provider>, { state: two({ rightPanel: { open: true, tab: 'files' } }) });
    ro.resizeAll(2000);
    expect(usePaneStore.getState().groupsOn).toBe(true);
    const a = document.querySelector('[data-chat-column="0"]') as HTMLElement;
    const b = document.querySelector('[data-chat-column="1"]') as HTMLElement;
    expect(within(a).getByRole('region', { name: 'Files' })).toHaveTextContent('files of the chat');
    expect(within(b).getByRole('region', { name: 'Files' })).toHaveTextContent('diff of the chat');
    expect(within(a).getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    // ticket 1930: Changes is a view of Files; there is no More button (the column's own panes light its named buttons only).
    expect(within(a).queryByTestId('panel-more')).toBeNull();
    expect(within(b).getByRole('button', { name: 'Files' })).toHaveAttribute('aria-pressed', 'true');
    // ids stay unique on the page: only the focused group carries the window panel's ids.
    expect(document.querySelectorAll('[data-panel-toggle="files"]')).toHaveLength(1);
    expect(a.querySelector('[data-panel-toggle="files"]')).not.toBeNull();
    expect(document.querySelectorAll('[id="panel-tab-files"]').length).toBeLessThanOrEqual(1);
  });

  it('a chat already on the row is focused, never added twice; closing a group never stops its chat', () => {
    const { store, client } = renderWithIdx(<ChatColumns />, { state: two() });
    ro.resizeAll(2000);
    const actions = createActions(client, store);
    act(() => actions.openInColumn('b'));
    expect(store.getState().columns.p1?.focus).toBe(1);
    act(() => actions.closeColumn(1));
    expect(store.getState().columns.p1).toBeUndefined();
    expect(client.calls.some((c) => /stop|interrupt|cancel/i.test(String(c.method)))).toBe(false);
  });

  it('minimums: with Details and a pane group open in each chat, a row too narrow for both scrolls sideways; no region goes under its minimum; focus draws no outline', () => {
    const layout = { columns: [{ id: 'c', size: 1, stacks: [{ id: 's', size: 1, tabs: ['info', 'files'] as ('info' | 'files')[], active: 'files' as const }] }] };
    usePaneStore.setState({ byChat: { 'chat:a': layout, 'chat:b': layout }, hidden: {} });
    const views = { files: <p>files of the chat</p>, info: <p>info</p> };
    renderWithIdx(<PaneViewsContext.Provider value={() => views}><ChatColumns /></PaneViewsContext.Provider>, { state: two({ rightPanel: { open: true, tab: 'files' } }) });
    ro.resizeAll(2000);
    const row = document.querySelector('[data-chat-columns]') as HTMLElement;
    expect(row).toHaveAttribute('data-overflow');
    expect(row.className).toContain('overflow-x-auto');
    for (const el of document.querySelectorAll<HTMLElement>('[data-chat-column]')) {
      expect(Number.parseFloat(el.style.width)).toBeGreaterThanOrEqual(GROUPS.chatMin + PANES.detailsRowWidth + GROUPS.paneMin);
      expect(Number.parseFloat((el.querySelector('[data-group-chat]') as HTMLElement).style.width)).toBeGreaterThanOrEqual(GROUPS.chatMin);
      expect(el.className).toContain('shrink-0');
    }
    // ticket 2029: focus is shown by the head's quiet fill: no bar, no ring, and every title keeps its full ink.
    expect(document.querySelector('[data-focus-bar]')).toBeNull();
    const heads = [...document.querySelectorAll<HTMLElement>('[data-column-head]')];
    expect(heads).toHaveLength(2);
    expect(heads.filter((h) => h.className.includes('bg-hover'))).toHaveLength(1);
  });

  it('a chat that is placed, moved, swapped, filled over or beside one that closed keeps its own DOM node, its place in the page and its typed text', () => {
    const c = makeSession({ id: 'c', projectId: 'p1', title: 'Chat C' });
    const base = two();
    const { store, client } = renderWithIdx(<ChatColumns />, { state: { ...base, sessions: { ...base.sessions, c } } });
    ro.resizeAll(2000);
    const actions = createActions(client, store);
    const nodeOf = (id: string) => document.querySelector(`[data-chat-column="${store.getState().columns.p1!.slots.indexOf(id)}"]`) as HTMLElement;
    const a = nodeOf('a'); const b = nodeOf('b');
    const box = a.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'half a thought' } });
    const moved: Node[] = [];
    const watch = new MutationObserver((l) => l.forEach((m) => moved.push(...m.removedNodes)));
    watch.observe(a.parentElement!, { childList: true });
    const steps = [() => actions.placeChat('a', 1, 'bottom'), () => actions.placeChat('c', 0, 'left'), () => actions.placeChat('a', 0, 'middle'),
      () => actions.arrangeChats('col'), () => actions.moveChatTo('bottom', 0), () => actions.toggleFillChat(0), () => actions.toggleFillChat(0), () => actions.closeColumn(store.getState().columns.p1!.slots.indexOf('c'))];
    for (const step of steps) {
      act(() => { step(); });
      expect(nodeOf('a')).toBe(a); expect(nodeOf('b')).toBe(b);
      expect(a.querySelector('textarea')).toBe(box); expect(box.value).toBe('half a thought');
    }
    watch.takeRecords().forEach((m) => moved.push(...m.removedNodes));
    watch.disconnect();
    expect(moved).not.toContain(a); expect(moved).not.toContain(b);
  });
});
