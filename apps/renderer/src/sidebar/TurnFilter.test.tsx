import { SIMPLER, TURN, MOTION_RULES } from '#config';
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

/*
 * IDX-502: whose turn it is. The sidebar names a blocker Needs you (the cause word), never Your turn. The turn filter, Come back and
 * Mark as handled are gone (Put away is the lifecycle verb). An unfocused column still says Not sure.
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
  it('a row says Needs you only while the chat is blocked on you; a finished reply, a working chat and an idle one say nothing there', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { ...st.sessions, i: { ...st.sessions.i!, status: 'needs_you', providerSessionId: 'p' } }, attention: [makeAttention({ sessionId: 'i', projectId: 'p1', kind: 'question' })] } });
    const row = (name: RegExp) => screen.getAllByRole('button', { name }).find((b) => b.parentElement?.hasAttribute('data-chat-row'))!.parentElement!; // the whole row (ticket 1176: the meta sits beside the button)
    expect(within(row(/Fix login/)).queryByRole('img', { name: new RegExp(`^${SIMPLER.copy.turnLabel.you}`) })).toBeNull();
    expect(row(/Fix login/).parentElement!.querySelector('[data-turn-rail]')).toBeNull();
    // ticket 1159: a working chat's row now carries its state word (the status mark's word), not the turn tag.
    expect(row(/Write docs/).querySelector('[data-turn-tag]')).toBeNull();
    expect(row(/Write docs/).querySelector('[data-state-word]')).toBeNull(); // IDX-1183 (RM-26): the glyph says it, the word is the hover text
    expect(row(/Write docs/).querySelector('[data-glyph]')).not.toBeNull();
    // IDX-755 / IDX-1183: the blocked chat is listed once, in the Needs you group, with one mark (the question square); no project row repeats it.
    expect(screen.queryAllByRole('button', { name: /Old idea/ }).find((b) => b.parentElement?.hasAttribute('data-chat-row'))).toBeUndefined();
    const needs = document.querySelector('[data-needs-row="i"]')!;
    expect(needs.querySelector('[data-glyph]')).toHaveAttribute('data-glyph', 'approval');
    expect(needs.querySelector('[data-turn-tag]')).toBeNull();
  });

  it('nothing to say: no filter row on a quiet sidebar', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { i: st.sessions.i } } });
    expect(screen.queryByRole('group', { name: TURN.filter.aria })).toBeNull();
  });

  it('a request that waits is Needs you and agrees with the attention item', () => {
    const st = state();
    renderWithIdx(<Sidebar />, { state: { ...st, sessions: { ...st.sessions, i: { ...st.sessions.i!, status: 'needs_you', providerSessionId: 'p' } }, attention: [makeAttention({ sessionId: 'i', projectId: 'p1', kind: 'question' })] } });
    // IDX-755 / IDX-1163: the row and the Needs you group read one rule: the pinned group lists it, the row has its dot.
    expect(document.querySelector('[data-needs-row="i"]')).not.toBeNull();
    expect(screen.queryAllByRole('button', { name: /Old idea/ }).find((b) => b.parentElement?.hasAttribute('data-chat-row'))).toBeUndefined(); // IDX-1183: once, not twice
    expect(document.querySelector('[data-needs-row="i"] [data-glyph]')).toHaveAttribute('data-glyph', 'approval');
  });

  it('the row menu has no Come back, Clear come-back, Mark as handled or Put away', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    fireEvent.contextMenu(screen.getByRole('button', { name: /Old idea/ }));
    for (const gone of [TURN.flag.label, TURN.flag.clear, TURN.flag.handled]) {
      expect(screen.queryByRole('menuitem', { name: gone }), gone).toBeNull();
    }
    expect(screen.getByRole('menuitem', { name: /^Archive/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.queryByRole('menuitem', { name: 'Put away' })).toBeNull();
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

  it('IDX-1183 (R2-01): a working chat has NO loader in the header (it had a second one beside the pill); the live line under the answer is the one working mark', () => {
    header(makeSession({ id: 'w', projectId: 'p1', status: 'working', providerSessionId: 'x' }));
    const bar = screen.getByRole('banner', { name: 'Chat' });
    expect(bar.querySelector('[data-turn-working]')).toBeNull();
    expect(bar.querySelector('[data-loader-mark]')).toBeNull();
    expect(screen.queryByTestId('chat-status-pill')).toBeNull(); // Working is not a pill either
  });

  it('a Grok chat in a terminal that went quiet shows no tag in front; an unfocused column still says Not sure, judged from the output', () => {
    header(makeSession({ id: 'g', projectId: 'p1', kind: 'grok', profileId: 'grok', status: 'done', providerSessionId: 'x', handoff: { terminalId: 't', since: now } }));
    expect(screen.getByRole('banner', { name: 'Chat' }).querySelector('[data-turn-tag]')).toBeNull();
    const info = { turn: 'unknown', cause: 'quiet', text: TURN.cli.grok.quiet, basis: 'output', flagged: false, remindAt: null, reminderDue: false } as never;
    const { container } = render(<TurnTag info={info} variant="header" column now={now} />);
    const tag = container.querySelector('[data-turn-tag]')!;
    expect(within(tag as HTMLElement).getByText(TURN.label.unknown)).toBeInTheDocument();
    expect(tag.getAttribute('aria-description')).toContain(TURN.fromOutput);
  });

});
