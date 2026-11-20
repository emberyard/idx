import { CHAT_LABELS, labelsMatch, splitLabelFilters } from '#config';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LabelChips } from '../chat/LabelChips';
import { CommandPalette } from '../palette/CommandPalette';
import { DEFAULT_NAV } from '../store/nav';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { labelsMeta, withLabelTicket } from './aboutLine';
import { Sidebar } from './Sidebar';

/* IDX-702 (C1): rule-read labels on the sidebar row, the header chips and the ⌘K filters. */
const now = Date.now();
const LABELS = { ticket: 'IDX-123', branch: 'feat/IDX-123-sidebar', areas: ['apps/host'], cli: 'claude', pr: 9, did: { files: 7, add: 210, del: 40 } };

describe('pure helpers', () => {
  it('the labels part of the row line: the did line, and the ticket only when line 1 lacks it', () => {
    expect(labelsMeta({ labels: LABELS }, 'Tidy the sidebar')).toBe('IDX-123 · 7 files · +210 −40 · PR #9');
    expect(labelsMeta({ labels: LABELS }, 'IDX-123 · Tidy')).toBe('7 files · +210 −40 · PR #9');
    expect(labelsMeta({ labels: { cli: 'claude' } }, 'x')).toBe('');
    expect(labelsMeta({}, 'x')).toBe('');
  });
  it('only an automatic line 1 takes the ticket', () => {
    expect(withLabelTicket({ labels: LABELS, titleSource: 'auto-local' }, 'Tidy')).toBe('IDX-123 · Tidy');
    expect(withLabelTicket({ labels: LABELS, titleSource: 'user' }, 'Tidy')).toBe('Tidy');
    expect(withLabelTicket({ labels: LABELS, titleSource: 'cli' }, 'Tidy')).toBe('Tidy');
    expect(withLabelTicket({ labels: LABELS, titleSource: 'auto-local' }, '')).toBe('');
  });
  it('label: and ticket: words split off the query and match', () => {
    const f = splitLabelFilters('fix ticket:idx-12 label:"apps/host" label:claude sidebar');
    expect(f).toEqual({ text: 'fix sidebar', labels: ['apps/host', 'claude'], tickets: ['idx-12'] });
    expect(labelsMatch(LABELS, f)).toBe(true);
    expect(labelsMatch(LABELS, splitLabelFilters('ticket:other'))).toBe(false);
    expect(labelsMatch(LABELS, splitLabelFilters('label:pr9'))).toBe(true);
    expect(labelsMatch(undefined, splitLabelFilters('label:x'))).toBe(false);
    expect(labelsMatch(undefined, splitLabelFilters('plain words'))).toBe(true);
  });
});

describe('sidebar row', () => {
  beforeEach(() => {
    mockMatchMedia(() => true);
    usePrefs.setState({ turnMarks: {}, chatAboutLine: null, chatAboutChars: null, sidebarItems: { cliMark: true, rowMeta: true } });
  });
  const st = () => ({
    activeProjectId: 'p1', windowProjectIds: ['p1'],
    projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
    sessionsLoad: { p1: { status: 'ready' as const, error: null } },
    activeSessionByProject: { p1: 'a' },
    nav: { ...DEFAULT_NAV, expanded: ['p1'] },
    sessions: {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'IDX-123 · Tidy the sidebar', titleSource: 'auto-local', status: 'idle', lastEventAt: now, providerSessionId: 'pa', labels: LABELS }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'My own name', titleSource: 'user', status: 'idle', lastEventAt: now - 1000, providerSessionId: 'pb', labels: LABELS }),
    },
    messages: {
      a: [makeMessage({ id: 'a0', sessionId: 'a', role: 'user', ts: now - 10, parts: [textPart('Tidy the sidebar')] })],
      b: [makeMessage({ id: 'b0', sessionId: 'b', role: 'user', ts: now - 10, parts: [textPart('Plan the billing work')] })],
    },
  });
  it('the did line is the row hover text (a row is one line, ticket 1159); an automatic line 1 carries the ticket, a name you gave does not', () => {
    renderWithIdx(<Sidebar />, { state: st() });
    const auto = document.querySelector('[data-chat-row="a"]')!;
    expect(auto.querySelector('[data-preview]')).toBeNull();
    expect(auto.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('7 files · +210 −40 · PR #9'));
    expect(auto).toHaveTextContent('IDX-123 · Tidy the sidebar');
    const named = document.querySelector('[data-chat-row="b"]')!;
    expect(named).toHaveTextContent('My own name');
    expect(named).not.toHaveTextContent(/^IDX-123 · My own name/);
    expect(named.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('IDX-123 · 7 files'));
  });
  it('a narrow window keeps one-line rows: no did line', () => {
    mockMatchMedia(() => false);
    renderWithIdx(<Sidebar />, { state: st() });
    expect(document.querySelectorAll('[data-chat-row] [data-preview]').length).toBe(0);
  });
});

describe('header chips', () => {
  it('shows ticket, branch, area and PR; the did line is on the group tooltip; none when nothing is known', () => {
    const { unmount } = renderWithIdx(<LabelChips sessionId="a" />, { state: { sessions: { a: makeSession({ id: 'a', labels: LABELS }) } } });
    const group = screen.getByRole('group', { name: CHAT_LABELS.copy.chipsLabel });
    expect(within(group).queryByText('IDX-123')).toBeNull();
    expect(within(group).getByText('feat/IDX-123-sidebar')).toBeInTheDocument();
    expect(within(group).getByText('apps/host')).toBeInTheDocument();
    expect(within(group).queryByText('PR #9')).toBeNull();
    expect(group.getAttribute('aria-description')).toContain('7 files · +210 −40 · PR #9');
    unmount();
    renderWithIdx(<LabelChips sessionId="a" />, { state: { sessions: { a: makeSession({ id: 'a', labels: { cli: 'claude' } }) } } });
    expect(screen.queryByTestId('label-chips')).toBeNull();
  });

  it('ticket 819: every chip is a button with a tooltip that says what a click does; system folders are not areas; PR opens its page when known', async () => {
    const labels = { ...LABELS, areas: ['Users', 'apps/host'] };
    const { user } = renderWithIdx(<LabelChips sessionId="a" pr={{ number: 9, url: 'https://example.test/pull/9', state: 'OPEN', draft: false, checks: 'none' } as never} />, { state: { sessions: { a: makeSession({ id: 'a', labels }) } } });
    const group = screen.getByRole('group', { name: CHAT_LABELS.copy.chipsLabel });
    expect(within(group).queryByText('Users')).toBeNull();
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('data-label'))).toEqual(['branch', 'area', 'pr']);
    for (const b of buttons) expect(b.getAttribute('aria-label')).toMatch(/Click to/);
    expect(buttons[2]!.getAttribute('aria-label')).toBe(`PR #9. ${CHAT_LABELS.copy.prOpenTip(9)}`);
    await user.click(buttons[0]!);
    expect(await navigator.clipboard.readText()).toBe('feat/IDX-123-sidebar');
  });

  it('IDX-1183: each fact once: a branch label that repeats the header badge is no second chip', () => {
    renderWithIdx(<LabelChips sessionId="a" branch="feat/IDX-123-sidebar" />, { state: { sessions: { a: makeSession({ id: 'a', labels: LABELS }) } } });
    const group = screen.getByRole('group', { name: CHAT_LABELS.copy.chipsLabel });
    expect(within(group).queryByText('feat/IDX-123-sidebar')).toBeNull();
    expect(within(group).getByText('apps/host')).toBeInTheDocument();
  });

  it('ticket 819: a PR number read from chat text with no lookup result shows no PR chip, and no ticket chip', () => {
    renderWithIdx(<LabelChips sessionId="a" />, { state: { sessions: { a: makeSession({ id: 'a', labels: { ticket: 'ABC-1', pr: 123 } }) } } });
    expect(screen.queryByTestId('label-chips')).toBeNull();
  });

  it('ticket 819: the Settings switch hides all chips', () => {
    usePrefs.getState().update({ chatHeaderLabels: false });
    renderWithIdx(<LabelChips sessionId="a" />, { state: { sessions: { a: makeSession({ id: 'a', labels: LABELS }) } } });
    expect(screen.queryByTestId('label-chips')).toBeNull();
    usePrefs.getState().update({ chatHeaderLabels: null });
  });
});

describe('⌘K filters', () => {
  it('ticket: and label: list only the chats whose labels match, with no message search', async () => {
    const state = {
      paletteOpen: true, activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', name: 'idx', lastOpenedAt: 2 }) },
      sessions: {
        s1: makeSession({ id: 's1', projectId: 'p1', title: 'Alpha work', labels: { ticket: 'IDX-1', areas: ['apps/host'] } }),
        s2: makeSession({ id: 's2', projectId: 'p1', title: 'Beta work', labels: { ticket: 'IDX-2', areas: ['docs'] } }),
        s3: makeSession({ id: 's3', projectId: 'p1', title: 'Gamma work' }),
      },
    };
    const { user, client } = renderWithIdx(<CommandPalette />, { state });
    const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
    await user.type(input, 'ticket:idx-1');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('Alpha work');
    await user.clear(input);
    await user.type(input, 'label:docs');
    expect(screen.getByRole('option')).toHaveTextContent('Beta work');
    await user.clear(input);
    await user.type(input, 'label:apps work');
    expect(screen.getByRole('option')).toHaveTextContent('Alpha work');
    expect(client.calls.some((c) => c.method === 'session.search')).toBe(false);
  });
});
