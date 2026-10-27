import { CLI_MARK } from '#config';
import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { ProjectsPage } from '../projects/ProjectsPage';
import { SessionRow } from '../sidebar/SessionRow';
import { NeedsYouRail } from '../sidebar/NeedsYouRail';
import { makeAttention, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { installResizeObserver } from '../test/resizeObserver';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { agentOfSession, CliMark, defaultAgent } from './CliMark';

const profiles = [
  makeProfile({ id: 'personal' }),
  makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' }),
  makeProfile({ id: 'grk', label: 'Grok', provider: 'grok' }),
  makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }),
];
const CASES = [
  { agent: 'gemini', profileId: 'gem', kind: 'gemini' },
  { agent: 'antigravity', profileId: 'agy', kind: 'gemini' },
  { agent: 'grok', profileId: 'grk', kind: 'grok' },
  { agent: 'cursor', profileId: 'cur', kind: 'cursor' },
] as const;

describe('CLI identity mark (IDX-474)', () => {
  it('one source: five CLIs, each with a two-letter mark and a name', () => {
    expect(Object.keys(CLI_MARK.marks).sort()).toEqual(['antigravity', 'claude', 'cursor', 'gemini', 'grok']);
    expect(Object.keys(CLI_MARK.names).sort()).toEqual(Object.keys(CLI_MARK.marks).sort());
    for (const m of Object.values(CLI_MARK.marks)) expect(m).toHaveLength(2);
    expect(new Set(Object.values(CLI_MARK.marks)).size).toBe(5);
  });

  it('IDX-609: no mark uses a letter that reads as another in the system font (I, l, 1, O, 0)', () => {
    for (const m of Object.values(CLI_MARK.marks)) expect(m).not.toMatch(/[Il1O0]/);
  });

  it('resolves the CLI from the account (Antigravity is a Gemini-family account), else the kind; a shell chat has none', () => {
    expect(agentOfSession(makeSession({ profileId: 'agy', kind: 'gemini' }), profiles)).toBe('antigravity');
    expect(agentOfSession(makeSession({ profileId: 'gem', kind: 'gemini' }), profiles)).toBe('gemini');
    expect(agentOfSession(makeSession({ profileId: 'gone', kind: 'grok' }), profiles)).toBe('grok');
    expect(agentOfSession(makeSession({ profileId: 'gone', kind: 'shell' }), profiles)).toBeNull();
    expect(defaultAgent(profiles, null)).toBe('claude');
    expect(defaultAgent(profiles, 'cur')).toBe('cursor');
  });

  it.each(CASES)('a $agent chat shows its mark with an accessible name and tooltip', ({ agent, profileId, kind }) => {
    renderWithIdx(<CliMark session={makeSession({ profileId, kind })} />, { state: { profiles } });
    const mark = screen.getByRole('img', { name: `Runs on ${CLI_MARK.names[agent]}` });
    expect(mark).toHaveTextContent(CLI_MARK.marks[agent]);
    expect(mark).toHaveAttribute('title', `Runs on ${CLI_MARK.names[agent]}`);
    expect(mark).toHaveAttribute('data-cli-mark', agent);
  });

  it('the default CLI is unmarked: a Claude-only list is unchanged', () => {
    renderWithIdx(<CliMark session={makeSession({ profileId: 'personal', kind: 'claude' })} />, { state: { profiles } });
    expect(document.querySelector('[data-cli-mark]')).toBeNull();
  });

  it('follows the Settings default: with Cursor as default, Claude is the marked one', () => {
    usePrefs.setState({ defaultProfileId: 'cur' });
    try {
      renderWithIdx(<><CliMark session={makeSession({ id: 'a', profileId: 'personal', kind: 'claude' })} /><CliMark session={makeSession({ id: 'b', profileId: 'cur', kind: 'cursor' })} /></>, { state: { profiles } });
      expect(document.querySelectorAll('[data-cli-mark]')).toHaveLength(1);
      expect(screen.getByRole('img', { name: 'Runs on Claude' })).toBeInTheDocument();
    } finally { usePrefs.setState({ defaultProfileId: null }); }
  });
});

describe('CLI mark in every list (IDX-474)', () => {
  // ticket 617: the CLI mark and the second line are off by default (Settings ▸ Sidebar); this block tests them shown.
  beforeEach(() => { usePrefs.setState({ sidebarItems: { cliMark: true, rowMeta: true } }); });
  afterEach(() => { usePrefs.setState({ sidebarItems: {} }); });
  const title = 'A very long chat title that must be cut with an ellipsis long before the mark or the time ever lose their room in the row';

  it('sidebar row: mark after the title, the title still truncates, the time is still there', () => {
    renderWithIdx(<SessionRow session={makeSession({ title, profileId: 'grk', kind: 'grok', lastEventAt: Date.now() })} active={false} now={Date.now()} onSelect={() => {}} />, { state: { profiles } });
    const row = screen.getByRole('button', { name: new RegExp(title.slice(0, 20)) });
    const mark = within(row).getByRole('img', { name: 'Runs on Grok' });
    expect(mark.className).toContain('shrink-0');
    // ticket 609: one place on every row: in the trail, right before the time, after the title.
    const line = mark.closest('[data-row-trail]')!.parentElement!;
    const titleEl = line.querySelector('[class*="truncate"], [data-truncate]') ?? line.children[1]!;
    expect(titleEl.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mark.compareDocumentPosition(row.querySelector('time')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row).toHaveTextContent(title);
  });

  it('sidebar row of the default CLI has no mark when the about line is off', () => {
    usePrefs.getState().update({ chatAboutLine: false });
    renderWithIdx(<SessionRow session={makeSession({ title: 'Plain', lastEventAt: Date.now() })} active={false} now={Date.now()} onSelect={() => {}} />, { state: { profiles } });
    expect(document.querySelector('[data-cli-mark]')).toBeNull();
    usePrefs.getState().update({ chatAboutLine: null });
  });

  it('ticket 599: with the about line on, every chat row names its CLI, the default one too', () => {
    renderWithIdx(<SessionRow session={makeSession({ title: 'Plain', lastEventAt: Date.now() })} active={false} now={Date.now()} onSelect={() => {}} />, { state: { profiles } });
    expect(document.querySelector('[data-cli-mark="claude"]')).toHaveAccessibleName(/Claude/);
  });

  it('Needs you rail: marks the non-default CLI chat only', () => {
    const now = Date.now();
    renderWithIdx(<NeedsYouRail />, {
      state: {
        profiles,
        projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Cursor ask', profileId: 'cur', kind: 'cursor' }), s2: makeSession({ id: 's2', projectId: 'p1', title: 'Claude ask' }) },
        attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'question', since: now - 60_000 }), makeAttention({ sessionId: 's2', projectId: 'p1', kind: 'question', since: now - 30_000 })],
      },
    });
    const marks = document.querySelectorAll('[data-cli-mark]');
    expect(marks).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Runs on Cursor' })).toBeInTheDocument();
  });

  it('Projects page Recent chats: marked rows beside the title', () => {
    const ro = installResizeObserver();
    try {
      const now = Date.now();
      const state = {
        profiles,
        recentLoad: { status: 'ready' as const, error: null },
        projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: now }) },
        sessions: {
          a: makeSession({ id: 'a', projectId: 'p1', title: 'Gemini chat', profileId: 'gem', kind: 'gemini', lastEventAt: now - 1000 }),
          b: makeSession({ id: 'b', projectId: 'p1', title: 'Claude chat', lastEventAt: now - 2000 }),
        },
      };
      renderWithIdx(<ProjectsPage />, { state });
      act(() => ro.resizeAll(2400));
      const recent = document.querySelector('[data-projects-recent]')!;
      expect(recent).not.toBeNull();
      expect(within(recent as HTMLElement).getAllByRole('img', { name: /^Runs on / })).toHaveLength(1);
      expect(within(recent as HTMLElement).getByRole('img', { name: 'Runs on Gemini' })).toBeInTheDocument();
    } finally { ro.restore(); }
  });
});
