import { CHAT_ACTIONS, CHAT_LIST, LABS, PUT_AWAY, SIMPLER, SNOOZE } from '#config';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { resetKept } from './listKeep';
import { Sidebar } from './Sidebar';
import { CommandPalette } from '../palette/CommandPalette';
import { buildChatActions, type ChatActionOps, type ChatFacts } from '../chat/chatActions';
import { buildChatMenu } from '../chat/chatMenu';
import { migrationPlan } from '../store/putAway';
import { isSimpler, setSimplerForTest, startLabsFeed } from '../store/labs';
import { effectiveChatSort, DEFAULT_NAV } from '../store/nav';
import { wayBackOpen } from '../store/simpler';
import { usePrefs } from '../theme/prefs';
import { TurnTag } from '../chat/TurnTag';
import { SettingsView } from '../settings/SettingsView';
import { SettingsNav, SIMPLER_SECTIONS } from '../settings/SettingsNav';
import type { SettingsSection } from '../store/store';

/** ticket 737 S0 (Labs ▸ Simpler layout, ships On): one Put away, one fold, no Watch / Your turn, one vocabulary, a short chat menu, nine Settings sections. */
const now = Date.now();
const s = (id: string, o: object = {}) => makeSession({ id, projectId: 'p1', title: `Chat ${id}`, providerSessionId: `prov-${id}`, ...o });
const z = (sessionId: string, wakeAt: number | null = now + 3_600_000) => ({ sessionId, projectId: 'p1', wakeAt, since: now });
const base = (sessions: Record<string, ReturnType<typeof s>>, extra: object = {}) => ({
  recentLoad: { status: 'ready' as const, error: null },
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) },
  sessions, activeProjectId: 'p1', windowProjectIds: ['p1'], sessionsLoad: { p1: { status: 'ready' as const, error: null } }, ...extra,
});
const rows = (): string[] => [...document.querySelectorAll('[data-this-project] [data-chat-row]')].map((e) => e.getAttribute('data-chat-row')!);
const three = () => ({ a: s('a', { createdAt: now - 1000 }), b: s('b', { createdAt: now - 2000 }), c: s('c', { createdAt: now - 3000 }) });

beforeEach(() => { localStorage.clear(); resetKept(); useToasts.setState({ items: [] }); usePrefs.getState().update({ putAwayMigrated: now }); });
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
  comeBack: noop, clearComeBack: noop, markHandled: noop, park: noop, unpark: noop, snoozePreset: noop, wakeNow: noop,
  snooze: noop, clearSnooze: noop, expectTime: noop, expectCost: noop, clearExpect: noop, putAway: noop, bringBack: noop,
});
const LEGACY = ['comeBack', 'clearComeBack', 'markHandled', 'park', 'unpark', 'snoozeChat', 'wakeChat', 'snooze', 'clearSnooze', 'expect'];

describe('the switch', () => {
  it('ships On, reads On before the host answers, Off only when the host says so', () => {
    expect(LABS.features.find((f) => f.id === SIMPLER.labId)?.ships).toBe('on');
    setSimplerForTest(null);
    expect(isSimpler()).toBe(true);
    setSimplerForTest(false);
    expect(isSimpler()).toBe(false);
  });
  it('the Reopen cost hint switch is retired (the line is part of the recap)', () => {
    expect(LABS.features.find((f) => f.id === 'chats.reopen-cost')?.retired).toBe(true);
  });
  it('the way back is offered for 7 days after it was first seen', () => {
    expect(wayBackOpen(null, now)).toBe(false);
    expect(wayBackOpen(now - 86_400_000, now)).toBe(true);
    expect(wayBackOpen(now - SIMPLER.wayBackDays * 86_400_000, now)).toBe(false);
  });
});

describe('one lifecycle verb (pure)', () => {
  const ids = (f: ChatFacts) => buildChatActions('header', f, ops()).map((a) => a.id);
  it('Put away replaces the eight lifecycle rows; Bring back when put away or parked by the old layout', () => {
    const listed = ids(facts());
    expect(listed).toContain('putAway');
    for (const id of LEGACY) expect(listed, id).not.toContain(id);
    expect(ids(facts({ chatSnoozed: true }))).toContain('bringBack');
    expect(ids(facts({ parked: true }))).toEqual(expect.arrayContaining(['bringBack']));
    expect(ids(facts({ chatSnoozed: true }))).not.toContain('putAway');
  });
  it('Put away offers Until it replies first, then the snooze times; dimmed while the chat waits on you', () => {
    const a = buildChatActions('header', facts(), ops()).find((x) => x.id === 'putAway')!;
    expect(a.submenu!.map((e) => (e.kind === 'item' ? e.label : ''))).toEqual([PUT_AWAY.copy.untilReply, '1 hour', 'This evening', 'Tomorrow morning', 'Pick a time…']);
    const waiting = buildChatActions('header', facts({ turn: 'you', turnCause: 'approval' }), ops()).find((x) => x.id === 'putAway')!;
    expect(waiting.disabled).toBe(true);
    expect(waiting.reason).toBe(CHAT_ACTIONS.reasons.answerFirst);
  });
  it('the chat menu keeps at most SIMPLER.maxMenuRows rows at the top; every copy action is under Copy', () => {
    const menu = buildChatMenu(buildChatActions('header', facts(), ops()), { inFront: true });
    const top = menu.filter((e) => e.kind === 'item');
    expect(top.length).toBeLessThanOrEqual(SIMPLER.maxMenuRows);
    const copy = top.find((e) => e.kind === 'item' && e.id === 'copy-group');
    expect(copy && copy.kind === 'item' ? copy.submenu!.map((e) => (e.kind === 'item' ? e.label : '')) : []).toEqual(expect.arrayContaining(['Copy last answer', 'Copy transcript', 'Copy chat ID', 'Copy resume command']));
    for (const e of top) expect(['Copy last answer', 'Copy transcript', 'Copy chat ID'].includes(e.kind === 'item' ? e.label : '')).toBe(false);
  });
  it('the old layout keeps its rows (way back)', () => {
    const old = ids(facts({ simpler: false }));
    expect(old).toEqual(expect.arrayContaining(['comeBack', 'park', 'snoozeChat', 'expect']));
    expect(old).not.toContain('putAway');
  });
});

describe('the one-time copy into Put away (pure)', () => {
  const st = { sessions: { a: s('a'), b: s('b'), c: s('c', { archived: true }), d: s('d') }, snoozes: { d: z('d') } };
  it('parked chats become "until it replies"; a future come-back reminder becomes its time; nothing else moves', () => {
    const plan = migrationPlan(st, { a: 1, c: 1, d: 1, gone: 1 }, { b: { flagAt: 1, remindAt: now + 7_200_000 }, a: { flagAt: 1 }, x: { flagAt: 1, remindAt: now + 7_200_000 } }, now);
    expect(plan).toEqual([{ sessionId: 'a', wakeAt: null }, { sessionId: 'b', wakeAt: now + 7_200_000 }]);
  });
  it('a reminder that is due (or a flag with none) stays as it is: the chat stays listed', () => {
    expect(migrationPlan(st, {}, { b: { flagAt: 1, remindAt: now - 1 }, a: { flagAt: 1 } }, now)).toEqual([]);
  });
  it('runs once with the chats loaded, and keeps the old flags (Off shows them as before)', async () => {
    usePrefs.getState().update({ putAwayMigrated: null, parked: { b: now } });
    const { client } = renderWithIdx(<Sidebar />, { state: base(three()) });
    await waitFor(() => expect(client.calls.find((c) => c.method === 'snooze.set')?.params).toEqual({ sessionId: 'b', wakeAt: null }));
    await waitFor(() => expect(usePrefs.getState().putAwayMigrated).not.toBeNull());
    expect(usePrefs.getState().parked).toEqual({ b: now });
  });
});

describe('Put away in the sidebar', () => {
  it('the row menu has Put away (no Snooze, Done with this, Come back or Mark as handled); Until it replies asks the host with no time and offers Undo', async () => {
    const { user, client } = renderWithIdx(<Sidebar />, { state: base(three()) });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chat b/ }));
    for (const gone of [SNOOZE.copy.menu, CHAT_ACTIONS.park.label, CHAT_ACTIONS.comeBack.label, CHAT_ACTIONS.markHandled.label, CHAT_ACTIONS.snooze.label]) {
      expect(screen.queryByRole('menuitem', { name: gone }), gone).toBeNull();
    }
    await user.click(screen.getByRole('menuitem', { name: PUT_AWAY.copy.menu }));
    await user.click(await screen.findByRole('menuitem', { name: PUT_AWAY.copy.untilReply }));
    expect(client.calls.find((c) => c.method === 'snooze.set')?.params).toEqual({ sessionId: 'b', wakeAt: null });
    await waitFor(() => expect(useToasts.getState().items.at(-1)?.title).toContain('Put away “Chat b”'));
    act(() => useToasts.getState().items.at(-1)!.action!.onClick());
    await waitFor(() => expect(client.calls.some((c) => c.method === 'snooze.wake' && (c.params as { quiet?: boolean }).quiet === true)).toBe(true));
  });

  it('snoozed and parked chats share ONE "N put away" fold, each with when it comes back and Bring back', async () => {
    usePrefs.getState().update({ parked: { c: now } });
    const { user, client } = renderWithIdx(<Sidebar />, { state: base(three(), { snoozes: { b: z('b', now + 3_600_000) } }) });
    expect(rows()).toEqual(['a']);
    expect(document.querySelector('[data-parked-chats]')).toBeNull();
    expect(document.querySelector('[data-snoozed-chats]')).toBeNull();
    const fold = screen.getByRole('button', { name: new RegExp(PUT_AWAY.copy.row(2)) });
    await user.click(fold);
    expect(rows()).toEqual(['a', 'b', 'c']);
    expect(document.querySelector('[data-put-away-line="c"]')).toHaveTextContent(PUT_AWAY.copy.untilReply);
    await user.click(within(document.querySelector<HTMLElement>('[data-put-away-line="b"]')!).getByRole('button', { name: PUT_AWAY.copy.back }));
    expect(client.calls.find((c) => c.method === 'snooze.wake')?.params).toEqual({ sessionId: 'b', quiet: true });
    await user.click(within(document.querySelector<HTMLElement>('[data-put-away-line="c"]')!).getByRole('button', { name: PUT_AWAY.copy.back }));
    expect(usePrefs.getState().parked).toEqual({});
  });

  it('no Watch list, no Your turn filter and no clock, even when their old switches are on', () => {
    usePrefs.getState().update({ sidebarItems: { watch: true, turnFilter: true } });
    renderWithIdx(<Sidebar />, { state: base(three()) });
    expect(screen.queryByText('Watch')).toBeNull();
    expect(document.querySelector('[data-testid="time-button"]')).toBeNull();
    expect(document.querySelector('[data-turn-filter]')).toBeNull();
  });

  it('a stored "Your turn first" order reads as Latest activity', () => {
    expect(effectiveChatSort({ ...DEFAULT_NAV, chatSort: 'turn' }, 'p1')).toBe(CHAT_LIST.defaultSort);
    setSimplerForTest(false);
    expect(effectiveChatSort({ ...DEFAULT_NAV, chatSort: 'turn' }, 'p1')).toBe('turn');
  });

  it('⌘K: one command per Put away choice for the chat in front', async () => {
    const { user, client } = renderWithIdx(<CommandPalette />, { state: { ...base({ a: s('a') }), activeSessionByProject: { p1: 'a' }, paletteOpen: true } });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'Put away');
    const labels = screen.getAllByRole('option').map((o) => o.textContent ?? '');
    expect(labels.some((l) => l.startsWith(`${PUT_AWAY.copy.menu}: ${PUT_AWAY.copy.untilReply}`))).toBe(true);
    expect(labels.some((l) => l.startsWith('Snooze'))).toBe(false);
    await user.click(screen.getAllByRole('option').find((o) => o.textContent?.startsWith(`${PUT_AWAY.copy.menu}: 1 hour`))!);
    expect((client.calls.find((c) => c.method === 'snooze.set')?.params as { wakeAt: number }).wakeAt).toBeGreaterThan(now);
  });
});

describe('one attention vocabulary', () => {
  const info = (turn: 'you' | 'ai' | 'idle' | 'unknown', cause = 'approval') => ({ turn, cause, text: 'x', basis: 'exact', flagged: false, remindAt: null, reminderDue: false }) as unknown as Parameters<typeof TurnTag>[0]['info'];
  it('the header says Needs you (never Your turn); an unfocused column says Working, Not sure, and nothing for idle', () => {
    const { container, rerender } = render(<TurnTag info={info('you')} variant="header" now={now} />);
    expect(container.textContent).toBe('Needs you');
    rerender(<TurnTag info={info('unknown', 'none')} variant="header" now={now} column />);
    expect(container.textContent).toBe('Not sure');
    rerender(<TurnTag info={info('idle', 'none')} variant="header" now={now} column />);
    expect(container.textContent).toBe('');
    rerender(<TurnTag info={info('you', 'question')} variant="row" now={now} />);
    expect(container.textContent).toBe('answer');
  });
});

describe('Settings sections', () => {
  const visibleRows = () => [...document.querySelectorAll('[data-settings-row]')].filter((r) => !r.closest('[data-advanced-rows]')).length;
  it('the nav lists every section, with Labs between Data and About', () => {
    renderWithIdx(<SettingsNav />, { state: { view: 'settings', settingsSection: 'general' } });
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    const labels = within(nav).getAllByRole('button').map((b) => b.textContent).slice(0, SIMPLER.sections.length);
    expect(labels).toEqual(SIMPLER.sections.map((g) => g.label));
    const data = labels.indexOf('Data');
    expect(labels[data + 1]).toBe('Labs');
    expect(labels[data + 2]).toBe('About');
  });
  it(`General and Chats show at most ${SIMPLER.maxVisibleRows} rows together before Advanced is opened; Advanced opens the rest`, async () => {
    let total = 0;
    for (const section of ['general', 'chats'] as SettingsSection[]) {
      const { unmount } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: section } });
      total += visibleRows();
      expect(document.querySelector('[data-advanced]'), section).not.toBeNull();
      unmount();
    }
    expect(total).toBeLessThanOrEqual(SIMPLER.maxVisibleRows);
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    const before = document.querySelectorAll('[data-settings-row]').length;
    await user.click(document.querySelector<HTMLButtonElement>('[data-advanced-toggle="general"]')!);
    expect(document.querySelectorAll('[data-settings-row]').length).toBeGreaterThan(before);
    expect(screen.getByRole('switch', { name: 'Copy on select' })).toBeInTheDocument();
  });
  it('the Chat header and Show usage switches are gone; the line under each chat is one switch on Chats', () => {
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'chats' } });
    expect(screen.getByRole('switch', { name: SIMPLER.copy.rowLineLabel })).toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Chat header' })).toBeNull();
    expect(screen.queryByText('Watch')).toBeNull();
  });
  it('a section that holds old pages shows them as tabs; the time view opens from Diagnostics', () => {
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'about' } });
    expect(screen.getByRole('tab', { name: 'Diagnostics' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Labs' })).toBeNull();
    expect(SIMPLER_SECTIONS.every((g) => g.holds.every((h) => h !== 'time'))).toBe(true);
  });
  it('the way back is the first row of General while it is offered, and turns the switch Off', async () => {
    usePrefs.getState().update({ simplerSeenAt: now });
    const calls: Array<{ method: string; params: unknown }> = [];
    const f = LABS.features.find((x) => x.id === SIMPLER.labId)!;
    const fake = {
      call: (method: string, params: unknown) => { calls.push({ method, params }); return Promise.resolve({ features: [{ ...f, state: method === 'labs.set' ? 'off' : 'on', projects: [], cap: null }] }); },
      on: () => () => undefined, onStatus: () => () => undefined,
    } as unknown as Parameters<typeof startLabsFeed>[0];
    const stop = startLabsFeed(fake);
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    await waitFor(() => expect(isSimpler()).toBe(true));
    await user.click(screen.getByRole('button', { name: SIMPLER.copy.wayBack }));
    await waitFor(() => expect(calls.find((c) => c.method === 'labs.set')?.params).toEqual({ id: SIMPLER.labId, state: 'off' }));
    await waitFor(() => expect(isSimpler()).toBe(false));
    stop();
  });
});
