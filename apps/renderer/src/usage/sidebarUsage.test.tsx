import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { resetParts } from './barModel';
import { SidebarUsage } from './SidebarUsage';
import { setUsagePanelOpen } from './usagePanel';

const HOUR = 3_600_000;
const NOW = Date.now();
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'work', label: 'Company', kind: 'claude-subscription' }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
];
const usage = (id: string, five: number, week: number): AccountUsage => ({
  accountId: id, updatedAt: NOW - 5 * 60_000,
  windows: [{ id: 'five_hour', percent: five, resetsAt: NOW + 3 * HOUR + 20 * 60_000 }, { id: 'seven_day', percent: week, resetsAt: NOW + 3 * 24 * HOUR }],
});
const world = (profileId: string) => ({
  profiles,
  projects: { p1: makeProject({ id: 'p1', name: 'repo', kind: 'repo', path: '/code/repo' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Fix it', profileId }) },
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'],
});
beforeEach(() => { usePrefs.setState(sanitizePrefs({})); setUsagePanelOpen(false); });
afterEach(() => { useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); setUsagePanelOpen(false); });

describe('IDX-1247: the sidebar footer previews the open chat\'s usage', () => {
  it('names the open chat\'s account and its tightest window, not the first weekly pool', () => {
    useAccountMeta.setState({ usage: { personal: usage('personal', 10, 20), work: usage('work', 73, 41) }, details: {} });
    renderWithIdx(<SidebarUsage />, { state: world('work') });
    const footer = screen.getByTestId('sidebar-usage');
    expect(footer).toHaveAttribute('data-account', 'work');
    expect(within(footer).getByTestId('usage-who')).toHaveTextContent('Company');
    expect(within(footer).getByTestId('usage-figure')).toHaveTextContent('27% left');
    expect(within(footer).getByRole('meter')).toHaveAttribute('aria-valuenow', '27');
  });

  it('ticket 1264 (sweep S1): on a page (All chats, Inbox) the footer speaks for the default account, not the chat opened last', () => {
    useAccountMeta.setState({ usage: { personal: usage('personal', 10, 20), work: usage('work', 73, 41) }, details: {} });
    renderWithIdx(<SidebarUsage />, { state: { ...world('work'), view: 'chats' } });
    expect(screen.getByTestId('sidebar-usage')).toHaveAttribute('data-account', 'personal');
  });

  it('a CLI with no plan limit says so instead of borrowing another account\'s number', () => {
    useAccountMeta.setState({ usage: { personal: usage('personal', 10, 20) }, details: {} });
    renderWithIdx(<SidebarUsage />, { state: world('gemini') });
    const footer = screen.getByTestId('sidebar-usage');
    expect(within(footer).getByTestId('usage-who')).toHaveTextContent('Gemini');
    expect(within(footer).getByTestId('usage-figure')).toHaveTextContent('No plan limit');
    expect(within(footer).queryByRole('meter')).toBeNull();
  });

  it('the panel leads with the percent, then the reset read both ways, then other accounts', async () => {
    useAccountMeta.setState({ usage: { personal: usage('personal', 10, 20), work: usage('work', 73, 41) }, details: { work: { plan: 'Max' } as never } });
    const { user } = renderWithIdx(<SidebarUsage />, { state: world('work') });
    await user.click(screen.getByRole('button', { name: /Usage for Company/ }));
    const panel = await screen.findByTestId('usage-detail');
    const hero = within(panel).getByTestId('usage-hero');
    expect(within(hero).getByTestId('usage-hero-figure')).toHaveTextContent('27% left');
    expect(within(hero).getByTestId('usage-hero-figure')).toHaveClass('type-stat');
    expect(hero).toHaveTextContent('the 5-hour window');
    expect(within(hero).getByTestId('usage-reset').textContent).toMatch(/^Resets in 3 h 20 m · Today|^Resets in 3 h 20 m · \w{3}/);
    expect(panel.querySelector('[data-bar-detail="personal"]')).not.toBeNull();
    expect(panel).toHaveTextContent('Max');
  });
});

describe('IDX-1247: reset read relative and absolute together', () => {
  it('minutes, hours and days, with the weekday or Today', () => {
    const base = new Date(2026, 10, 20, 9, 0).getTime(); // a Friday morning
    expect(resetParts(base + 45 * 60_000, base)?.relative).toBe('in 45 m');
    expect(resetParts(base + 3 * HOUR + 20 * 60_000, base)).toEqual({ relative: 'in 3 h 20 m', absolute: expect.stringMatching(/^Today /) });
    expect(resetParts(base + 3 * 24 * HOUR, base)?.relative).toBe('in 3 d');
    expect(resetParts(base + 3 * 24 * HOUR, base)?.absolute).toMatch(/^Mon /);
    expect(resetParts(base - 1, base)).toBeUndefined();
    expect(resetParts(undefined, base)).toBeUndefined();
  });
});

describe('ticket 1247: nothing read yet', () => {
  it('names the account only: no "not read" words and no bar (ticket 1183 R2A2)', () => {
    useAccountMeta.setState({ usage: {}, details: {} });
    renderWithIdx(<SidebarUsage />, { state: world('personal') });
    const footer = screen.getByTestId('sidebar-usage');
    expect(within(footer).getByTestId('usage-who')).toHaveTextContent('Personal');
    expect(within(footer).queryByTestId('usage-figure')).toBeNull();
    expect(within(footer).queryByRole('meter')).toBeNull();
  });
});
