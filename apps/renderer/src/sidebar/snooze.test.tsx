import { PUT_AWAY, SNOOZE } from '#config';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { chatAttention } from '../store/attention';
import { hydrate } from '../store/hydrate';
import { chatSections } from '../store/selectors';
import { createIdxStore } from '../store/store';
import { useToasts } from '../ui/Toast';
import { useSnoozePicker } from '../store/useSnooze';
import { resetKept } from './listKeep';
import { Sidebar } from './Sidebar';
import { CommandPalette } from '../palette/CommandPalette';

/** IDX-698: Snooze. Pure sections and states, the host list in the store, the row menu, the "N snoozed" fold with Wake now, and Needs you winning. */
const now = Date.now();
const s = (id: string, o: object = {}) => makeSession({ id, projectId: 'p1', title: `Chat ${id}`, providerSessionId: `prov-${id}`, ...o });
const z = (sessionId: string, wakeAt: number | null = now + 3_600_000) => ({ sessionId, projectId: 'p1', wakeAt, since: now });

beforeEach(() => { localStorage.clear(); resetKept(); useToasts.setState({ items: [] }); });

describe('snooze (pure)', () => {
  const facts = (sessions: ReturnType<typeof s>[], attention: ReturnType<typeof makeAttention>[] = []) => ({ sessions: Object.fromEntries(sessions.map((x) => [x.id, x])), attention });
  it('a snoozed chat leaves every group for its own; a pinned one too; the rest is unchanged', () => {
    const list = [s('a', { createdAt: 3 }), s('b', { createdAt: 2 }), s('c', { createdAt: 1, pinned: true })];
    const out = chatSections(list, facts(list), null, { cap: 10, snoozed: { b: z('b'), c: z('c') } });
    expect(out.snoozed.map((x) => x.id)).toEqual(['b', 'c']);
    expect(out.active.map((x) => x.id)).toEqual(['a']);
    expect(out.pinned).toEqual([]);
    expect(out.total).toBe(3);
  });
  it('Needs you always overrides: a snoozed chat that waits on the person is listed', () => {
    const list = [s('a', { status: 'needs_you' }), s('b')];
    const out = chatSections(list, facts(list, [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission' })]), null, { cap: 10, snoozed: { a: z('a'), b: z('b') } });
    expect(out.active.map((x) => x.id)).toEqual(['a']);
    expect(out.snoozed.map((x) => x.id)).toEqual(['b']);
  });
  it('the attention state: snoozed hides the dot (state snoozed) but running and needs_you win', () => {
    const base = { unread: true, parked: false, snoozed: true };
    expect(chatAttention({ ...base, session: { status: 'done' } }).state).toBe('snoozed');
    expect(chatAttention({ ...base, session: { status: 'working' } }).state).toBe('running');
    expect(chatAttention({ ...base, session: { status: 'done' }, waiting: { cause: 'permission', since: 1 } }).state).toBe('needs_you');
    expect(chatAttention({ unread: true, parked: false, snoozed: false, session: { status: 'done' } }).state).toBe('new_reply');
  });
});

describe('snooze from the host', () => {
  it('hydrate reads the list, and snooze.changed replaces it', async () => {
    const host = createFakeHost({ 'snooze.list': () => [z('a')], 'project.list': () => [makeProject({ id: 'p1', kind: 'repo' })], 'window.list': () => [] });
    const store = createIdxStore('w1');
    const off = await hydrate(host, store);
    expect(Object.keys(store.getState().snoozes)).toEqual(['a']);
    host.emit('snooze.changed', { items: [z('b', null)] });
    expect(store.getState().snoozes).toEqual({ b: z('b', null) });
    off();
  });
  it('a host that does not know snoozes (older) leaves the list empty instead of failing the boot', async () => {
    const host = createFakeHost({ 'snooze.list': () => { throw new Error('Method not found'); }, 'project.list': () => [], 'window.list': () => [] });
    const store = createIdxStore('w1');
    const off = await hydrate(host, store);
    expect(store.getState().boot.status).toBe('ready');
    expect(store.getState().snoozes).toEqual({});
    off();
  });
});

const base = (sessions: Record<string, ReturnType<typeof s>>, extra: object = {}) => ({
  recentLoad: { status: 'ready' as const, error: null },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) },
  sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], sessionsLoad: { p1: { status: 'ready' as const, error: null } }, ...extra,
});
const rows = (): string[] => [...document.querySelectorAll('[data-this-project] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);
const three = () => ({ a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }), c: s('c', { createdAt: now - 3000 }) });

describe('snooze in the command palette', () => {
  it('⌘K lists one Put away command per choice for the chat in front; choosing one puts that chat away', async () => {
    const sessions = { a: s('a') };
    const { user, client } = renderWithIdx(<CommandPalette />, { state: { ...base(sessions), activeSessionByProject: { p1: 'a' }, paletteOpen: true } });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'Put away');
    const labels = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    for (const label of [PUT_AWAY.copy.untilReply, '1 hour', 'This evening', 'Tomorrow morning', 'Pick a time…']) {
      expect(labels.some((l) => l.startsWith(`${PUT_AWAY.copy.menu}: ${label}`)), label).toBe(true);
    }
    expect(labels.some((l) => l.startsWith('Snooze'))).toBe(false);
    await user.click(screen.getAllByRole('option').find((o) => o.textContent?.startsWith(`${PUT_AWAY.copy.menu}: ${PUT_AWAY.copy.untilReply}`))!);
    expect(client.calls.find((c) => c.method === 'snooze.set')?.params).toEqual({ sessionId: 'a', wakeAt: null });
  });
});

describe('snooze in the sidebar', () => {
  it('the row menu offers Put away with the five choices; 1 hour asks the host for now + 1 hour and offers Undo', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: base(three()) });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: PUT_AWAY.copy.menu }));
    for (const label of [PUT_AWAY.copy.untilReply, '1 hour', 'This evening', 'Tomorrow morning', 'Pick a time…']) {
      expect(await screen.findByRole('menuitem', { name: label })).toBeInTheDocument();
    }
    const t0 = Date.now();
    await user.click(screen.getByRole('menuitem', { name: '1 hour' }));
    const call = client.calls.find((c) => c.method === 'snooze.set')!;
    const p = call.params as { sessionId: string; wakeAt: number };
    expect(p.sessionId).toBe('b');
    expect(p.wakeAt).toBeGreaterThanOrEqual(t0 + 3_600_000);
    expect(p.wakeAt).toBeLessThan(Date.now() + 3_600_000 + 1);
    await waitFor(() => expect(useToasts.getState().items.at(-1)?.title).toContain('Put away “Chat b”'));
    act(() => useToasts.getState().items.at(-1)!.action!.onClick());
    await waitFor(() => expect(client.calls.some((c) => c.method === 'snooze.wake' && (c.params as { quiet?: boolean }).quiet === true)).toBe(true));
  });

  it('Until it replies sends a null time; Pick a time opens a dialog that refuses the past and sends the picked time', async () => {
    const { user, client } = renderWithIdx(<><Sidebar /><SnoozePickerForTest /></>, { state: base(three()) });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat a(?!ctions)/ }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: PUT_AWAY.copy.menu }));
    await user.click(await screen.findByRole('menuitem', { name: PUT_AWAY.copy.untilReply }));
    expect(client.calls.find((c) => c.method === 'snooze.set')?.params).toEqual({ sessionId: 'a', wakeAt: null });

    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: PUT_AWAY.copy.menu }));
    await user.click(await screen.findByRole('menuitem', { name: /Pick a time/ }));
    const input = document.querySelector<HTMLInputElement>('[data-snooze-time]')!;
    expect(input).not.toBeNull();
    expect(input).toHaveAttribute('role', 'combobox');
    fireEvent.change(input, { target: { value: '2020-01-01T09:00' } });
    await user.click(document.querySelector<HTMLButtonElement>('[data-snooze-confirm]')!);
    expect(document.querySelector('[data-snooze-error]')).toHaveTextContent(SNOOZE.copy.pickPast);
    expect(client.calls.filter((c) => c.method === 'snooze.set')).toHaveLength(1);
    const future = new Date(Date.now() + 2 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    fireEvent.change(input, { target: { value: `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T09:30` } });
    await user.click(document.querySelector<HTMLButtonElement>('[data-snooze-confirm]')!);
    const sent = client.calls.filter((c) => c.method === 'snooze.set').at(-1)!.params as { sessionId: string; wakeAt: number };
    expect(sent.sessionId).toBe('b');
    expect(new Date(sent.wakeAt).getHours()).toBe(9);
    expect(new Date(sent.wakeAt).getMinutes()).toBe(30);
    expect(document.querySelector('[data-snooze-picker]')).toBeNull();
  });

  it('the picker offers In 1 hour, This evening, Tomorrow morning and Next week, and In 1 hour is about an hour ahead', async () => {
    const { user, client } = renderWithIdx(<SnoozePickerForTest />, { state: base(three()) });
    act(() => useSnoozePicker.getState().open('b'));
    const t0 = Date.now();
    await user.click(screen.getByRole('button', { name: 'Choose a date and time' }));
    for (const label of ['In 1 hour', 'This evening', 'Tomorrow morning', 'Next week']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'In 1 hour' }));
    await user.click(document.querySelector<HTMLButtonElement>('[data-snooze-confirm]')!);
    const sent = client.calls.find((c) => c.method === 'snooze.set')!.params as { sessionId: string; wakeAt: number };
    expect(sent.sessionId).toBe('b');
    // The field stores a minute, so the instant is the start of that minute.
    expect(sent.wakeAt).toBeGreaterThanOrEqual(t0 + 3_600_000 - 60_000);
    expect(sent.wakeAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
  });

  it('put-away chats fold into one "N put away" row; it lists them with their time and Bring back', async () => {
    const { user, client, store } = renderWithIdx(<Sidebar />, { state: base(three(), { snoozes: { b: z('b', now + 3_600_000), c: z('c', null) } }) });
    expect(rows()).toEqual(['a']);
    const fold = screen.getByRole('button', { name: new RegExp(PUT_AWAY.copy.row(2)) });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    await user.click(fold);
    expect(rows()).toEqual(['a', 'b', 'c']);
    const line = document.querySelector('[data-put-away-line="c"]')!;
    expect(line).toHaveTextContent(PUT_AWAY.copy.untilReply);
    await user.click(within(line as HTMLElement).getByRole('button', { name: PUT_AWAY.copy.back }));
    expect(client.calls.find((c) => c.method === 'snooze.wake')?.params).toEqual({ sessionId: 'c', quiet: true });
    act(() => store.setState({ snoozes: { b: z('b') } }));
    expect(rows()).toEqual(['a', 'c', 'b']);
    expect(screen.getByRole('button', { name: new RegExp(PUT_AWAY.copy.row(1)) })).toBeInTheDocument();
  });

  it('a chat that needs you is in the Needs you group, not in its list, while put away (Needs you always overrides)', () => {
    const sessions = { a: s('a', { createdAt: now - 1000, status: 'needs_you' }), b: s('b', { createdAt: now - 2000 }) };
    renderWithIdx(<Sidebar />, { state: base(sessions, { snoozes: { a: z('a'), b: z('b') }, attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission' })] }) });
    expect(rows()).toEqual([]); // IDX-1183: listed once, in the Needs you group
    expect(screen.getByTestId('needs-you-group')).toHaveTextContent('Chat a');
    expect(screen.getByRole('button', { name: new RegExp(PUT_AWAY.copy.row(1)) })).toBeInTheDocument();
  });

  it('a snoozed chat that has a New reply shows no dot until it wakes, and wakes with the dot', () => {
    const sessions = { a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }) };
    const { store } = renderWithIdx(<Sidebar />, { state: base(sessions, { snoozes: { b: z('b') }, live: { a: true, b: true }, attention: [makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'done' })] }) });
    expect(document.querySelector('[data-glyph="unread"]')).toBeNull(); // the fold is closed and the other chat has no reply
    act(() => store.setState({ snoozes: {} })); // the host woke it
    expect(rows()).toEqual(['a', 'b']);
    expect(document.querySelector('[data-chat-row="b"] [data-glyph="done"]')).not.toBeNull(); // it came back with the New reply dot
  });

  it('a put-away chat offers Bring back (not Put away) in its menu', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: base(three(), { snoozes: { b: z('b') } }) });
    await user.click(screen.getByRole('button', { name: new RegExp(PUT_AWAY.copy.row(1)) }));
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.queryByRole('menuitem', { name: PUT_AWAY.copy.menu })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: PUT_AWAY.copy.back }));
    expect(client.calls.find((c) => c.method === 'snooze.wake')?.params).toEqual({ sessionId: 'b', quiet: true });
  });
});

import { SnoozePicker as SnoozePickerForTest } from '../chat/SnoozePicker';
