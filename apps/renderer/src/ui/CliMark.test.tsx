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
import { useTheme } from '../theme/theme';
import { agentOfSession, CliMark, cliMarkLabel, defaultAgent } from './CliMark';
import { SessionHeader } from '../chat/SessionHeader';
import { CommandPalette } from '../palette/CommandPalette';
import { SettingsView } from '../settings/SettingsView';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests (sidebar/simpler.test.tsx).
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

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
  it('one source: eight CLIs, each with a two-letter mark and a name', () => {
    expect(Object.keys(CLI_MARK.marks).sort()).toEqual(['antigravity', 'claude', 'cursor', 'dsh', 'gemini', 'grok', 'kimi', 'opencode']);
    expect(Object.keys(CLI_MARK.names).sort()).toEqual(Object.keys(CLI_MARK.marks).sort());
    for (const m of Object.values(CLI_MARK.marks)) expect(m).toHaveLength(2);
    expect(new Set(Object.values(CLI_MARK.marks)).size).toBe(8);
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
    const name = `Runs on ${CLI_MARK.products[agent]} \u00b7 ${profiles.find((p) => p.id === profileId)!.label}`;
    const mark = screen.getByRole('img', { name });
    expect(mark.querySelector('[data-brand-icon]')).toHaveAttribute('data-brand-icon', agent);
    expect(mark).toHaveAttribute('title', name);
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
      expect(screen.getByRole('img', { name: /^Runs on Claude/ })).toBeInTheDocument();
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
    const row = screen.getByRole('button', { name: new RegExp(title.slice(0, 20)) }).closest('[data-chat-row]') as HTMLElement;
    const mark = within(row).getByRole('img', { name: /^Runs on Grok Build/ });
    expect(mark.className).toContain('shrink-0');
    // ticket 609: one place on every row: in the trail, right before the time, after the title.
    const line = mark.closest('[data-row-trail]')!.parentElement!;
    const titleEl = line.querySelector('[class*="truncate"], [data-truncate]') ?? line.children[1]!;
    expect(titleEl.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mark.compareDocumentPosition(row.querySelector('time')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row).toHaveTextContent(title);
  });

  it('ticket 1159: a sidebar row of the default CLI shows no mark', () => {
    usePrefs.getState().update({ rowLine: false });
    renderWithIdx(<SessionRow session={makeSession({ title: 'Plain', lastEventAt: Date.now() })} active={false} now={Date.now()} onSelect={() => {}} />, { state: { profiles } });
    expect(document.querySelectorAll('[data-cli-mark]')).toHaveLength(0);
    usePrefs.getState().update({ rowLine: null });
  });

  it('ticket 1159: with the about line on, the default CLI is still left unmarked', () => {
    renderWithIdx(<SessionRow session={makeSession({ title: 'Plain', lastEventAt: Date.now() })} active={false} now={Date.now()} onSelect={() => {}} />, { state: { profiles } });
    expect(document.querySelector('[data-cli-mark]')).toBeNull();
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
    expect(screen.getByRole('img', { name: /^Runs on Cursor CLI/ })).toBeInTheDocument();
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
      expect(within(recent as HTMLElement).getByRole('img', { name: /^Runs on Gemini CLI/ })).toBeInTheDocument();
    } finally { ro.restore(); }
  });
});

describe('one CliMark everywhere a chat is named (IDX-712)', () => {
  const models = [{ value: 'opus-x', displayName: 'Big Model', description: '' }];
  afterEach(() => { usePrefs.setState({ cliMarkColour: null }); });

  it('the tooltip and accessible name say the CLI product, the model and the account', () => {
    renderWithIdx(<CliMark always session={makeSession({ profileId: 'personal', kind: 'claude', model: 'opus-x' })} />, { state: { profiles, models } });
    const mark = screen.getByRole('img', { name: 'Runs on Claude · Big Model · Personal' });
    expect(mark).toHaveAttribute('title', 'Runs on Claude · Big Model · Personal');
  });

  it('a model id the list cannot name and a removed account are left out, never guessed', () => {
    const s = makeSession({ profileId: 'gone', kind: 'grok', model: 'grok-9.9-build-fast' });
    expect(cliMarkLabel('grok', s, profiles, models)).toBe('Runs on Grok Build');
  });

  it('IDX-1172: monochrome by default (a logo never competes with a status); Colour is an opt-in; an amber or red card stays mono', () => {
    const s = makeSession({ profileId: 'grk', kind: 'grok' });
    renderWithIdx(<><CliMark session={s} /><span data-card><CliMark session={s} surface="warning" /></span><CliMark agent="claude" always /></>, { state: { profiles } });
    const mark = () => document.querySelector('[data-cli-mark="grok"]')!;
    const onCard = () => document.querySelector('[data-card] [data-cli-mark]')!;
    expect(usePrefs.getState().cliMarkColour).toBeNull();
    expect(mark()).toHaveAttribute('data-cli-tone', 'mono');
    expect(document.querySelector('[data-cli-mark="claude"] svg')).toHaveAttribute('fill', 'currentColor');
    expect(mark().className).toContain('text-sidebar-subtle-foreground');
    expect(onCard()).toHaveAttribute('data-cli-tone', 'mono');
    expect(onCard().className).toContain('text-attn-text');
    act(() => usePrefs.setState({ cliMarkColour: true }));
    expect(mark()).toHaveAttribute('data-cli-tone', 'colour');
    expect(mark().querySelector('[data-brand-icon]')?.getAttribute('data-brand-icon')).toBe('grok');
    expect(mark().querySelector('[data-brand-icon]')).toHaveAttribute('data-brand-tone', 'colour');
    expect(mark().querySelector('svg')!.getAttribute('class')).toContain('text-foreground');
    expect(onCard()).toHaveAttribute('data-cli-tone', 'mono');
    // The vendor orange reaches 3:1 on the dark window and sidebar but not on the light ones (2.87 / 2.65): there it is drawn in ink even when colour is on.
    act(() => useTheme.setState({ resolved: 'dark' }));
    expect(document.querySelector('[data-cli-mark="claude"] svg')).toHaveAttribute('fill', '#D97757');
    act(() => useTheme.setState({ resolved: 'light' }));
    expect(document.querySelector('[data-cli-mark="claude"] svg')).toHaveAttribute('fill', 'currentColor');
    act(() => useTheme.setState({ resolved: 'dark' }));
    act(() => usePrefs.setState({ cliMarkColour: false }));
    expect(mark()).toHaveAttribute('data-cli-tone', 'mono');
    expect(mark().querySelector('svg')).toHaveAttribute('fill', 'currentColor');
  });

  it('Gemini and Antigravity draw their own multi-colour art with ids unique per copy (colour on)', () => {
    act(() => usePrefs.setState({ cliMarkColour: true }));
    act(() => useTheme.setState({ resolved: 'dark' }));
    renderWithIdx(<><CliMark agent="gemini" always /><CliMark agent="gemini" always size="md" /><CliMark agent="antigravity" always /></>, { state: { profiles } });
    const ids = [...document.querySelectorAll('[data-cli-mark] linearGradient, [data-cli-mark] filter')].map((n) => n.id);
    expect(ids.length).toBeGreaterThan(8);
    expect(new Set(ids).size).toBe(ids.length);
    expect(document.querySelectorAll('[data-brand-icon="gemini"] path').length).toBeGreaterThan(1);
  });

  it('two sizes: lists sm (18 px box), the chat header md (20 px box)', () => {
    renderWithIdx(<><CliMark agent="cursor" always /><CliMark agent="gemini" always size="md" /></>, { state: { profiles } });
    expect(document.querySelector('[data-cli-mark="cursor"]')!.className).toContain('h-badge');
    expect(document.querySelector('[data-cli-mark="gemini"]')!.className).toContain('h-kbd');
    expect(screen.getByRole('img', { name: 'Runs on Cursor CLI' })).toBeInTheDocument();
  });

  it('chat header: names the CLI of every chat (the default one too), right after the title; a narrow header drops it', () => {
    const ro = installResizeObserver();
    try {
      const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Header chat', providerSessionId: 'prov-1', model: 'opus-x' });
      renderWithIdx(<SessionHeader />, { state: { profiles, models, activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' }) }, sessions: { s1 } } });
      act(() => ro.resizeAll(1200));
      const header = screen.getByRole('banner', { name: 'Chat' });
      const mark = within(header).getByRole('img', { name: 'Runs on Claude · Big Model · Personal' });
      expect(mark).toHaveTextContent('Claude');
      expect(mark.className).toContain('h-kbd');
      const title = within(header).getByRole('button', { name: /^Rename chat/ });
      expect(title.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      act(() => ro.resizeAll(CLI_MARK.headerHideBelow - 1));
      // ticket 1176: a narrow header keeps the mark (it never vanishes) and drops the name.
      const narrow = within(header).getByRole('img', { name: 'Runs on Claude · Big Model · Personal' });
      expect(narrow).not.toHaveTextContent('Claude');
    } finally { ro.restore(); }
  });

  it('⌘K: every chat carries one mark, including the default CLI', () => {
    renderWithIdx(<CommandPalette />, {
      state: {
        profiles, paletteOpen: true, activeProjectId: 'p1',
        projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
        sessions: { a: makeSession({ id: 'a', projectId: 'p1', title: 'Grok work', profileId: 'grk', kind: 'grok' }), b: makeSession({ id: 'b', projectId: 'p1', title: 'Claude work' }) },
      },
    });
    // ticket 935: two chats of one project are drawn under that project.
    const chats = screen.getByRole('group', { name: 'Chats in idx' });
    const options = within(chats).getAllByRole('option');
    const grok = options.find((o) => o.textContent?.includes('Grok work'))!;
    const claude = options.find((o) => o.textContent?.includes('Claude work'))!;
    expect(within(grok).getAllByRole('img', { name: /^Runs on / })).toHaveLength(1);
    expect(within(claude).getAllByRole('img', { name: /^Runs on / })).toHaveLength(1);
    expect(within(grok).getByRole('img', { name: /^Runs on / })).toHaveAttribute('data-cli-mark', 'grok');
    expect(within(claude).getByRole('img', { name: /^Runs on / })).toHaveAttribute('data-cli-mark', 'claude');
  });

  it('Settings ▸ Appearance ▸ CLI marks: preview of all six, Colour / Monochrome sets the pref', async () => {
    const { user } = renderWithIdx(<SettingsView />, { state: { profiles, settingsSection: 'appearance' } as never });
    const section = await screen.findByRole('region', { name: CLI_MARK.copy.section });
    expect(within(section).getAllByRole('img', { name: /^Runs on / })).toHaveLength(8);
    await user.click(within(section).getByRole('radio', { name: CLI_MARK.copy.mono }));
    expect(usePrefs.getState().cliMarkColour).toBeNull();
    await user.click(within(section).getByRole('radio', { name: CLI_MARK.copy.colour }));
    expect(usePrefs.getState().cliMarkColour).toBe(true);
  });
});
