import { TURN } from '#config';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { SessionHeader } from '../chat/SessionHeader';
import { TurnTag } from '../chat/TurnTag';
import { DEFAULT_NAV } from '../store/nav';
import { turnFor } from '../store/turn';
import { makeAttention, makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { Sidebar } from './Sidebar';
import { useTurnFilter } from './turnFilterStore';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests (sidebar/simpler.test.tsx).
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

/*
 * IDX-502: whose turn it is. Real sidebar and header over seeded chats: the tag on a row, the filter row with its counts, the list that takes
 * the place of the sections, the "Come back to this" flag (menu, sticky until a reply), its reminder, and the honest "Not sure" of a CLI
 * in a terminal.
 */
const now = Date.now();
const state = () => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
  sessionsLoad: { p1: { status: 'ready' as const, error: null } },
  activeSessionByProject: { p1: 'a' },
  nav: { ...DEFAULT_NAV, expanded: ['p1'] },
  profiles: [makeProfile({ id: 'personal' }), makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' })],
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', status: 'done', lastEventAt: now, providerSessionId: 'prov-a' }),
    w: makeSession({ id: 'w', projectId: 'p1', title: 'Write docs', status: 'working', lastEventAt: now - 1000, providerSessionId: 'prov-w' }),
    i: makeSession({ id: 'i', projectId: 'p1', title: 'Old idea', status: 'idle', lastEventAt: now - 2000 }),
  },
});

beforeEach(() => {
  localStorage.clear();
  usePrefs.setState({ turnMarks: {}, sidebarItems: { turnFilter: true } }); // ticket 617: the filter row is opt-in; this file tests it
  useTurnFilter.setState({ filter: 'all' });
  useToasts.setState({ items: [] });
});

describe('whose turn it is: sidebar (IDX-502)', () => {
  it('ticket 617: a row says Your turn only while the chat is blocked on you; a finished reply, a working chat and an idle one say nothing there', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { ...st.sessions, i: { ...st.sessions.i!, status: 'needs_you', providerSessionId: 'p' } }, attention: [makeAttention({ sessionId: 'i', projectId: 'p1', kind: 'question' })] } });
    const row = (name: RegExp) => screen.getAllByRole('button', { name }).find((b) => b.parentElement?.hasAttribute('data-chat-row'))!;
    expect(within(row(/Fix login/)).queryByRole('img', { name: new RegExp(`^${TURN.label.you}`) })).toBeNull();
    expect(row(/Fix login/).parentElement!.querySelector('[data-turn-rail]')).toBeNull();
    expect(within(row(/Write docs/)).queryByText(TURN.label.ai)).toBeNull();
    // ticket 645: the row shows the cause word alone; "Your turn" is in its accessible name and tooltip.
    expect(within(row(/Old idea/)).getByRole('img', { name: new RegExp(`^${TURN.label.you}`) })).toHaveTextContent(/^question$/);
    expect(row(/Old idea/).parentElement!.querySelector('[data-turn-rail]')).toHaveAttribute('data-turn-rail', 'question');
  });

  it('the filter shows the counts, replaces the sections by the chats of that turn, and goes back', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state() });
    const group = screen.getByRole('group', { name: TURN.filter.aria });
    expect(within(group).getByRole('button', { name: /Your turn/ })).toHaveTextContent('0'); // ticket 617: a finished reply is not Your turn
    expect(within(group).getByRole('button', { name: /Your turn/ })).toBeDisabled();
    expect(within(group).getByRole('button', { name: /AI working/ })).toHaveTextContent('1');
    expect(within(group).getByRole('button', { name: /Come back/ })).toBeDisabled(); // nothing flagged
    await user.click(within(group).getByRole('button', { name: /AI working/ }));
    const list = screen.getByRole('region', { name: TURN.filter.heading.ai });
    expect(within(list).getByText('Write docs')).toBeInTheDocument();
    expect(within(list).queryByText('Fix login')).toBeNull();
    expect(screen.queryByRole('region', { name: 'This project' })).toBeNull(); // hidden, not mounted twice
    await user.click(within(list).getByRole('button', { name: TURN.filter.clear }));
    expect(screen.queryByRole('region', { name: TURN.filter.heading.ai })).toBeNull();
    expect(screen.getByRole('button', { name: /Old idea/ })).toBeVisible();
  });

  it('the sections come back by themselves when the last chat of the chosen turn is answered', async () => {
    const st = state();
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...st, sessions: { ...st.sessions, a: { ...st.sessions.a!, status: 'needs_you' } }, attention: [makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission' })] } });
    await user.click(within(screen.getByRole('group', { name: TURN.filter.aria })).getByRole('button', { name: /Your turn/ }));
    expect(useTurnFilter.getState().filter).toBe('you');
    act(() => store.setState((s) => ({ attention: [], sessions: { ...s.sessions, a: { ...s.sessions.a!, status: 'working' } } })));
    expect(useTurnFilter.getState().filter).toBe('all');
  });

  it('nothing to say: no filter row on a quiet sidebar', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { i: st.sessions.i } } });
    expect(screen.queryByRole('group', { name: TURN.filter.aria })).toBeNull();
  });

  it('a request that waits is Your turn (approval) and agrees with Needs you', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { ...st.sessions, i: { ...st.sessions.i!, status: 'needs_you', providerSessionId: 'p' } }, attention: [makeAttention({ sessionId: 'i', projectId: 'p1', kind: 'question' })] } });
    const row = screen.getAllByRole('button', { name: /Old idea/ }).find((b) => b.querySelector('[data-turn-tag]'))!;
    expect(row.querySelector('[data-turn-tag="you"]')).toHaveAttribute('data-turn-cause', 'question');
  });

  it('Come back to this: from the row menu, with a reminder choice; sticky; cleared by a reply or Clear', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: state() });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Old idea/ }));
    await user.click(screen.getByRole('menuitem', { name: TURN.flag.label }));
    await user.click(await screen.findByRole('menuitem', { name: TURN.flag.reminders[1]!.label }));
    const mark = usePrefs.getState().turnMarks.i!;
    expect(mark.flagAt).toBeGreaterThan(0);
    expect(mark.remindAt! - mark.flagAt!).toBe(3_600_000);
    expect(screen.getByRole('button', { name: /Old idea/ }).querySelector('[data-turn-flag]')).not.toBeNull();
    expect(within(screen.getByRole('group', { name: TURN.filter.aria })).getByRole('button', { name: /Come back/ })).toHaveTextContent('1');
    // The menu now offers Clear instead.
    fireEvent.contextMenu(screen.getByRole('button', { name: /Old idea/ }));
    expect(screen.queryByRole('menuitem', { name: TURN.flag.label })).toBeNull();
    expect(screen.getByRole('menuitem', { name: TURN.flag.clear })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    // A reply in the chat ends it.
    act(() => store.setState({ messages: { i: [makeMessage({ id: 'u9', sessionId: 'i', role: 'user', parts: [textPart('ok')], ts: Date.now() + 5 })] } }));
    expect(screen.getByRole('button', { name: /Old idea/ }).querySelector('[data-turn-flag]')).toBeNull();
  });

  it('Clear come-back flag removes it, and Mark as handled closes a finished reply (until something new happens)', async () => {
    usePrefs.setState({ turnMarks: { i: { flagAt: now - 10 } } });
    const { user, store } = renderWithIdx(<Sidebar />, { state: state() });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Old idea/ }));
    await user.click(screen.getByRole('menuitem', { name: TURN.flag.clear }));
    expect(usePrefs.getState().turnMarks.i).toBeUndefined();
    fireEvent.contextMenu(screen.getByRole('button', { name: /Fix login/ }));
    await user.click(screen.getByRole('menuitem', { name: TURN.flag.handled }));
    const causeOf = () => turnFor(store.getState(), store.getState().sessions.a!, usePrefs.getState().turnMarks, Date.now())?.cause;
    expect(causeOf()).toBe('handled');
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, a: { ...s.sessions.a!, status: 'working' } } })));
    act(() => store.setState((s) => ({ sessions: { ...s.sessions, a: { ...s.sessions.a!, status: 'done', lastEventAt: Date.now() + 1000 } } })));
    expect(causeOf()).toBe('finished');
  });

  // ticket 632: was "dimmed with the reason" (ticket 473); the row is now left out while it cannot work.
  it('Mark as handled is left out while nothing is waiting, or while a request must be answered first', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { ...st.sessions, w: { ...st.sessions.w!, status: 'needs_you' } }, attention: [makeAttention({ sessionId: 'w', projectId: 'p1', kind: 'permission' })] } });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Old idea/ }));
    expect(screen.queryByRole('menuitem', { name: new RegExp(TURN.flag.handled) })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Chat actions' }), { key: 'Escape' });
    fireEvent.contextMenu(screen.getAllByRole('button', { name: /Write docs/ }).find((b) => b.parentElement?.hasAttribute('data-chat-row'))!); // the Needs you rail has one too
    expect(screen.getByRole('menu', { name: 'Chat actions' })).not.toHaveTextContent('Answer the request first');
    expect(screen.queryByRole('menuitem', { name: new RegExp(TURN.flag.handled) })).toBeNull();
  });

  it('a reminder that is due shows one toast with Open chat, once', () => {
    usePrefs.setState({ turnMarks: { i: { flagAt: now - 7_200_000, remindAt: now - 1000 } } });
    const { rerender } = renderWithIdx(<Sidebar />, { state: state() });
    expect(useToasts.getState().items.map((t) => t.title)).toEqual([TURN.flag.reminderToast('Old idea')]);
    expect(useToasts.getState().items[0]!.action?.label).toBe(TURN.flag.reminderOpen);
    expect(screen.getByRole('button', { name: /Old idea/ }).querySelector('[data-turn-flag]')).not.toBeNull();
    rerender(<div />);
  });
});

describe('whose turn it is: chat header (IDX-502)', () => {
  const header = (s: ReturnType<typeof makeSession>, extra: Record<string, unknown> = {}) =>
    renderWithIdx(<SessionHeader />, { state: { ...state(), activeSessionByProject: { p1: s.id }, sessions: { [s.id]: s }, ...extra } });

  // ticket 632 (H1): the header of the chat you are reading says what the row says: a tag only when it is blocked on you; working is one slow ring.
  it('a finished chat in front shows no tag (quiet, like its row)', () => {
    header(makeSession({ id: 'a', projectId: 'p1', status: 'done', providerSessionId: 'x' }));
    expect(screen.getByRole('banner', { name: 'Chat' }).querySelector('[data-turn-tag]')).toBeNull();
  });

  it('a working chat shows one slow ring with the CLI\'s sentence on hover, no words', () => {
    header(makeSession({ id: 'w', projectId: 'p1', status: 'working', providerSessionId: 'x' }));
    const tag = screen.getByRole('banner', { name: 'Chat' }).querySelector('[data-turn-tag]')!;
    expect(tag).toHaveAttribute('data-turn-tag', 'ai');
    expect(tag.querySelector('[data-turn-working] [data-loader-mark=moving]')).not.toBeNull();
    expect(tag.textContent).toBe('');
    expect(tag.getAttribute('title')).toContain(TURN.lead.ai);
  });

  it('a Grok chat in a terminal that went quiet shows no tag in front; an unfocused column still says Not sure, judged from the output', () => {
    header(makeSession({ id: 'g', projectId: 'p1', kind: 'grok', profileId: 'grok', status: 'done', providerSessionId: 'x', handoff: { terminalId: 't', since: now } }));
    expect(screen.getByRole('banner', { name: 'Chat' }).querySelector('[data-turn-tag]')).toBeNull();
    const info = { turn: 'unknown', cause: 'quiet', text: TURN.cli.grok.quiet, basis: 'output', flagged: false, remindAt: null, reminderDue: false } as never;
    const { container } = render(<TurnTag info={info} variant="header" column now={now} />);
    const tag = container.querySelector('[data-turn-tag]')!;
    expect(within(tag as HTMLElement).getByText(TURN.label.unknown)).toBeInTheDocument();
    expect(tag.getAttribute('title')).toContain(TURN.fromOutput);
  });

  it('shows the flag with its words and Clear in the ⋯ menu', async () => {
    usePrefs.setState({ turnMarks: { a: { flagAt: now - 10 } } });
    const { user } = header(makeSession({ id: 'a', projectId: 'p1', status: 'idle', providerSessionId: 'x' }));
    expect(screen.getByRole('banner', { name: 'Chat' }).querySelector('[data-turn-flag]')).toHaveTextContent(TURN.flag.tag);
    await user.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(screen.getByRole('menuitem', { name: TURN.flag.clear })).toBeInTheDocument();
  });
});
