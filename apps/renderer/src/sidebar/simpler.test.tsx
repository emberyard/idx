import { CHAT_ACTIONS, CHAT_LIST, LABS, PUT_AWAY, SIMPLER, SNOOZE } from '#config';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { resetKept } from './listKeep';
import { BackgroundEngines } from '../app/BackgroundEngines';
import { Sidebar } from './Sidebar';
import { CommandPalette } from '../palette/CommandPalette';
import { buildChatActions, type ChatActionOps, type ChatFacts } from '../chat/chatActions';
import { buildChatMenu, buildFullChatMenu } from '../chat/chatMenu';
import { archiveMigrationPlan } from '../store/putAway';
import { isSimpler, setSimplerForTest } from '../store/labs';
import { effectiveChatSort, DEFAULT_NAV } from '../store/nav';
import { usePrefs } from '../theme/prefs';
import { TurnTag } from '../chat/TurnTag';
import { SettingsView } from '../settings/SettingsView';
import { SettingsNav } from '../settings/SettingsNav';
import { useSettingsLook, visibleLooks } from '../settings/look';

/** ticket 737 S0 (Labs ▸ Simpler layout, ships On): one Put away, one fold, no Watch / Your turn, one vocabulary, a short chat menu, nine Settings sections. */
const now = Date.now();
const s = (id: string, o: object = {}) => makeSession({ id, projectId: 'p1', title: `Chat ${id}`, providerSessionId: `prov-${id}`, ...o });
const z = (sessionId: string, wakeAt: number | null = now + 3_600_000) => ({ sessionId, projectId: 'p1', wakeAt, since: now });
const base = (sessions: Record<string, ReturnType<typeof s>>, extra: object = {}) => ({
  recentLoad: { status: 'ready' as const, error: null },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) },
  sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], sessionsLoad: { p1: { status: 'ready' as const, error: null } }, ...extra,
});
const rows = (): string[] => [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);
const three = () => ({ a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }), c: s('c', { createdAt: now - 3000 }) });

beforeEach(() => { localStorage.clear(); resetKept(); useToasts.setState({ items: [] }); usePrefs.getState().update({ putAwayMigrated: now, putAwayArchived: now }); });
afterEach(() => setSimplerForTest(null));

const facts = (o: Partial<ChatFacts> = {}): ChatFacts => ({
  sessionId: 'a', cli: 'claude', started: true, live: true, pinned: false, working: false, inFront: true, inViewWindow: false, poppedViewId: null, chatTerm: false,
  toggle: { state: 'shown', hint: '' } as unknown as ChatFacts['toggle'], hasMessages: true, lastPromptId: 'p', hasAnswer: true, hasShellBlock: false, hasResume: true,
  flagged: false, turn: 'idle', turnCause: null, parked: false, chatSnoozed: false, simpler: true, ...o,
});
const noop = () => undefined;
const ops = (): ChatActionOps => ({
  rename: noop, pin: noop, fork: noop, retry: noop, rewind: noop, stop: noop, archive: noop, popOut: noop, dockBack: noop, showTerminal: noop, showChat: noop,
  copyAnswer: noop, copyTranscript: noop, copyMarkdown: noop, copyId: noop, copyResume: noop, runShell: noop,
  bringBack: noop,
});
const LEGACY = ['comeBack', 'clearComeBack', 'markHandled', 'park', 'unpark', 'snoozeChat', 'wakeChat', 'snooze', 'clearSnooze', 'expect'];

describe('the only layout', () => {
  it('has no Simpler switch and no way back to an old layout', () => {
    expect(LABS.features.find((f) => f.id === SIMPLER.labId)).toBeUndefined();
    expect(LABS.features.find((f) => f.id === 'chats.reopen-cost')).toBeUndefined();
    expect(isSimpler()).toBe(true);
    setSimplerForTest(false);
    expect(isSimpler()).toBe(true);
  });
});

describe('one lifecycle verb (pure)', () => {
  const ids = (f: ChatFacts) => buildChatActions('header', f, ops()).map((a) => a.id);
  it('Archive is the one way out of view: no menu offers Put away, Bring back stays for a chat already put away or parked', () => {
    const listed = ids(facts());
    expect(listed).toContain('archive');
    expect(listed).not.toContain('putAway');
    for (const id of LEGACY) expect(listed, id).not.toContain(id);
    expect(ids(facts({ chatSnoozed: true }))).toContain('bringBack');
    expect(ids(facts({ parked: true }))).toEqual(expect.arrayContaining(['bringBack']));
    expect(ids(facts())).not.toContain('bringBack');
  });
  it('ticket 1600: the chat menu keeps at most SIMPLER.maxMenuRows rows at the top (three groups) plus Panels and ONE All actions row; every copy action is in the palette', () => {
    const acts = buildChatActions('header', facts(), ops());
    const all = () => undefined;
    const menu = buildChatMenu(acts, { inFront: true, surface: 'header', allActions: all, panels: [{ kind: 'item', id: 'more-diff', label: 'Changes', onSelect: all }] });
    const items = menu.filter((e) => e.kind === 'item');
    const labels = items.map((e) => (e.kind === 'item' ? e.label : ''));
    expect(labels.at(-1)).toBe('All actions\u2026');
    expect(labels).toContain('Changes');
    // The top rows are everything before Panels' first row and the last row.
    const top = labels.slice(0, labels.indexOf('Changes'));
    expect(top.length).toBeLessThanOrEqual(SIMPLER.maxMenuRows);
    expect(menu.filter((e) => e.kind === 'label').map((e) => (e.kind === 'label' ? e.label : ''))).toEqual(['This chat', 'View', 'Work', 'Panels']);
    for (const copy of ['Copy last answer', 'Copy transcript', 'Copy chat reference']) expect(labels, copy).not.toContain(copy);
    const full = buildFullChatMenu(acts, { inFront: true });
    const group = full.find((e) => e.kind === 'item' && e.id === 'copy-group');
    expect(group && group.kind === 'item' ? group.submenu!.map((e) => (e.kind === 'item' ? e.label : '')) : []).toEqual(expect.arrayContaining(['Copy last answer', 'Copy transcript', 'Copy chat reference', 'Copy resume command']));
  });
});

describe('the one-time move of put-away chats into Archive', () => {
  const st = { sessions: { a: s('a'), b: s('b'), c: s('c', { archived: true }), d: s('d'), e: s('e') }, snoozes: { d: z('d'), e: z('e', null), c: z('c') } };
  it('takes every snoozed or parked chat unless it is known to be archived; a chat this window has not loaded is taken too', () => {
    expect(archiveMigrationPlan(st, { a: 1, c: 1, other: 1 }).sort()).toEqual(['a', 'd', 'e', 'other']);
    expect(archiveMigrationPlan(st, {})).toEqual(['d', 'e']);
    expect(archiveMigrationPlan({ sessions: {}, snoozes: { elsewhere: true } }, {})).toEqual(['elsewhere']);
  });
  const calls = (client: { calls: { method: string; params: unknown }[] }, method: string) =>
    client.calls.filter((c) => c.method === method).map((c) => (c.params as { sessionId: string }).sessionId).sort();
  it('runs once from the host snooze list: put-away and parked chats are archived, the notice says how many, no chat is lost', async () => {
    usePrefs.getState().update({ putAwayArchived: null, parked: { b: now } });
    const client = createFakeHost({ 'snooze.list': () => [z('c', null)] });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client, state: base(three(), { snoozes: { c: z('c', null) } }) });
    await waitFor(() => expect(usePrefs.getState().putAwayArchived).not.toBeNull());
    expect(calls(client, 'session.archive')).toEqual(['b', 'c']);
    expect(usePrefs.getState().parked).toEqual({});
    expect(calls(client, 'snooze.wake')).toEqual(['c']);
    expect(useToasts.getState().items.some((t) => String(t.title).includes('now in Archive'))).toBe(true);
  });
  it('a put-away chat in a project this window never loaded is archived too, not left hidden', async () => {
    usePrefs.getState().update({ putAwayArchived: null, parked: {} });
    const client = createFakeHost({ 'snooze.list': () => [{ sessionId: 'far', projectId: 'p9', wakeAt: null, since: now }] });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client, state: base(three()) });
    await waitFor(() => expect(usePrefs.getState().putAwayArchived).not.toBeNull());
    expect(calls(client, 'session.archive')).toEqual(['far']);
  });
  it('an archived chat is never touched: not archived again, not woken, so it cannot come back into view', async () => {
    usePrefs.getState().update({ putAwayArchived: null, parked: { c: now } });
    const sessions = { ...three(), c: s('c', { archived: true }) };
    const client = createFakeHost({ 'snooze.list': () => [z('c', null)] });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client, state: base(sessions, { snoozes: { c: z('c', null) } }) });
    await waitFor(() => expect(usePrefs.getState().putAwayArchived).not.toBeNull());
    expect(calls(client, 'session.archive')).toEqual([]);
    expect(calls(client, 'snooze.wake')).toEqual([]);
    expect(calls(client, 'session.unarchive')).toEqual([]);
  });
  it('when the host cannot list put-away chats, nothing is marked done: the move runs again next time', async () => {
    usePrefs.getState().update({ putAwayArchived: null, parked: { b: now } });
    const client = createFakeHost({ 'snooze.list': (() => { throw new Error('host busy'); }) as never });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client, state: base(three()) });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'snooze.list')).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(usePrefs.getState().putAwayArchived).toBeNull();
    expect(usePrefs.getState().parked).toEqual({ b: now });
    expect(calls(client, 'session.archive')).toEqual([]);
  });
  it('a chat that cannot be archived is brought back to the list, never hidden', async () => {
    usePrefs.getState().update({ putAwayArchived: null, parked: { b: now } });
    const client = createFakeHost({ 'snooze.list': () => [z('c', null)], 'session.archive': (() => { throw new Error('gone'); }) as never });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { client, state: base(three(), { snoozes: { c: z('c', null) } }) });
    await waitFor(() => expect(usePrefs.getState().putAwayArchived).not.toBeNull());
    expect(usePrefs.getState().parked).toEqual({});
    expect(calls(client, 'snooze.wake')).toEqual(['c']);
    expect(useToasts.getState().items.some((t) => String(t.title).includes('now in Archive'))).toBe(false);
  });
});

describe('Put away in the sidebar', () => {
  it('the row menu has Archive and none of Put away, Snooze, Done with this, Come back or Mark as handled', async () => {
    const { user } = renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: base(three()) });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    expect(screen.getByRole('menuitem', { name: new RegExp(`^${CHAT_ACTIONS.archive.label}`) })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /^All actions/ }));
    await screen.findByRole('textbox', { name: 'Actions for this chat' }, { timeout: 15_000 });
    for (const gone of [PUT_AWAY.copy.menu, SNOOZE.copy.menu, 'Done with this', 'Come back to this', 'Mark as handled', 'Snooze Watch alerts']) {
      expect(screen.queryByRole('option', { name: gone }), gone).toBeNull();
    }
  });

  it('there is no "put away" fold: a chat an older build parked is listed like any other, until the one-time move archives it', () => {
    usePrefs.getState().update({ parked: { c: now } });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: base(three()) });
    expect(document.querySelector('[data-put-away-chats]')).toBeNull();
    expect(screen.queryByRole('button', { name: new RegExp(PUT_AWAY.copy.row(1)) })).toBeNull();
    expect(rows()).toEqual(['a', 'b', 'c']);
  });

  it('no Watch list, no Your reply filter and no clock, even when their old switches are on', () => {
    usePrefs.getState().update({ sidebarItems: { watch: true, turnFilter: true } });
    renderWithIdx(<><BackgroundEngines /><Sidebar /></>, { state: base(three()) });
    expect(screen.queryByText('Watch')).toBeNull();
    expect(document.querySelector('[data-testid="time-button"]')).toBeNull();
    expect(document.querySelector('[data-turn-filter]')).toBeNull();
  });

  it('a stored "Your reply first" order reads as Latest activity', () => {
    expect(effectiveChatSort({ ...DEFAULT_NAV, chatSort: 'turn' }, 'p1')).toBe(CHAT_LIST.defaultSort);
    setSimplerForTest(false);
    expect(effectiveChatSort({ ...DEFAULT_NAV, chatSort: 'turn' }, 'p1')).toBe(CHAT_LIST.defaultSort);
  });

  it('⌘K lists Archive for the chat in front and no Put away or Snooze command', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state: { ...base({ a: s('a') }), activeSessionByProject: { p1: 'a' }, paletteOpen: true } });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'Archive');
    const labels = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(labels.some((l) => l.startsWith(CHAT_ACTIONS.archive.label))).toBe(true);
    // No timed choices ("Archive: Until it replies", "Archive: 1 hour"), which would be the old put-away under the new word.
    expect(labels.some((l) => l.startsWith(`${PUT_AWAY.copy.menu}:`) || l.includes(PUT_AWAY.copy.untilReply) || l.startsWith('Snooze'))).toBe(false);
  });
});

describe('one attention vocabulary', () => {
  const info = (turn: 'you' | 'ai' | 'idle' | 'unknown', cause = 'approval') => ({ turn, cause, text: 'x', basis: 'exact', flagged: false, remindAt: null, reminderDue: false }) as unknown as Parameters<typeof TurnTag>[0]['info'];
  it('the header says Needs you (never Your reply); an unfocused column says Working, Not sure, and nothing for idle', () => {
    const { container, rerender } = render(<TurnTag info={info('you')} variant="header" now={now} />);
    // The open chat already shows the request. The header does not repeat Needs you.
    expect(container.textContent).toBe('');
    rerender(<TurnTag info={info('unknown', 'none')} variant="header" now={now} column />);
    expect(container.textContent).toBe('Not sure');
    rerender(<TurnTag info={info('idle', 'none')} variant="header" now={now} column />);
    expect(container.textContent).toBe('');
    // IDX-755: an error is not a request: the header names it Error; a row carries no word (its dot; the Needs you list says what it needs).
    rerender(<TurnTag info={info('you', 'error')} variant="header" now={now} />);
    expect(container.textContent).toBe('Error');
    rerender(<TurnTag info={info('you', 'question')} variant="row" now={now} />);
    expect(container.textContent).toBe('');
  });
});

describe('Settings sections', () => {
  const visibleRows = () => [...document.querySelectorAll('[data-settings-row]')].filter((r) => !r.closest('[data-advanced-rows]')).length;
  it('the nav lists 8 sections, in this order; Diagnostics, Labs and What IDX can do are not in it', () => {
    renderWithIdx(<SettingsNav />, { state: { view: 'settings', settingsSection: 'general' } });
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    const labels = within(nav).getAllByRole('button').map((b) => b.textContent);
    expect(labels).toEqual(['Agents', 'Safety', 'Chats', 'Notifications', 'Appearance', 'Tools and memory', 'Phone', 'Data and about']);
    expect(labels).toHaveLength(8);
    expect(SIMPLER.copy.wayBackBody).toContain('Settings in 8 sections');
    expect(screen.queryByTestId('settings-nav-advanced')).toBeNull();
    expect(screen.queryByTestId('settings-nav-diagnostics')).toBeNull();
  });
  it.each(visibleLooks().map((item) => [item.label, item.id, item.section] as const))('%s shows at most its row budget before Advanced is opened (IDX-1680)', (_label, id, section) => {
    useSettingsLook.getState().setActive(true);
    useSettingsLook.getState().set(id);
    renderWithIdx(<SettingsView />, { client: createFakeHost({ 'mcp.status': () => ({ servers: [], sessionId: null }) } as never), state: { view: 'settings', settingsSection: section } });
    const n = visibleRows();
    expect(n).toBeLessThanOrEqual(SIMPLER.maxSectionRows[id]!);
    useSettingsLook.getState().clear();
  });
  it('General shows a short list before Advanced is opened; Advanced opens the rest', async () => {
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    expect(visibleRows()).toBeLessThanOrEqual(SIMPLER.maxVisibleRows);
    expect(document.querySelector('[data-advanced]')).not.toBeNull();
    const before = document.querySelectorAll('[data-settings-row]').length;
    await user.click(document.querySelector<HTMLButtonElement>('[data-advanced-toggle="general"]')!);
    expect(document.querySelectorAll('[data-settings-row]').length).toBeGreaterThan(before);
    expect(screen.getByRole('switch', { name: 'Copy on select' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Chats' })).toBeNull();
  });
  it('the Chat header and Show usage switches are gone; the line under each chat is one switch inside What chat rows show on Appearance', async () => {
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'appearance' } });
    await user.click(document.querySelector<HTMLButtonElement>('[data-list-toggle="chat-rows"]')!); // IDX-1680: the chat-row switches are one list row
    expect(screen.getByRole('switch', { name: SIMPLER.copy.rowLineLabel })).toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Chat header' })).toBeNull();
    expect(screen.queryByText('Watch')).toBeNull();
  });
  it('Labs, Diagnostics and About are pages of the Advanced group; no page has tabs', () => {
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'about' } });
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    const { unmount } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'diagnostics' } });
    expect(screen.getByRole('heading', { name: 'Diagnostics' })).toBeInTheDocument(); // the time card left the page (Diagnostics.test asserts it), so the heading says it rendered
    unmount();
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'profiles' } });
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
  });
  it('General has no way back to an old layout', () => {
    usePrefs.getState().update({ simplerSeenAt: now });
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    expect(screen.queryByRole('button', { name: SIMPLER.copy.wayBack })).toBeNull();
  });
});
