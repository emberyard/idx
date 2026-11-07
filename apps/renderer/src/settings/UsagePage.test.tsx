import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USAGE_ABSENT, USAGE_PAGE } from '#config';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { makeProfile, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { useLabsStore } from '../store/labs';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const C = USAGE_PAGE.copy;
const H = 3_600_000;
const NOW = Date.now();
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'key', label: 'API key', kind: 'claude-api-key', metered: true }),
];
const usage: AccountUsage = {
  accountId: 'personal', updatedAt: NOW - 120_000,
  windows: [{ id: 'five_hour', percent: 82, resetsAt: NOW + 2 * H }, { id: 'seven_day', percent: 40, resetsAt: NOW + 3 * 24 * H }],
  check: { at: NOW - 120_000, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'rate_limited', message: 'Claude asked for a pause.' } },
};
const lab = (state: 'on' | 'off'): void => {
  useLabsStore.setState({ snapshot: { features: [{ id: USAGE_PAGE.labId, name: 'Usage page', what: 'w', writes: 'Nothing.', since: '0.1.60', ships: 'on', limited: { kind: 'projects' }, state, projects: [], cap: null }] }, load: 'ready' });
};
const day = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const sample = (windowId: string, percent: number, at: number) => ({ accountId: 'personal', windowId, percent, resetsAt: NOW + 2 * H, source: 'sdk-usage' as const, basis: 'measured' as const, measuredAt: at });
const host = () => createFakeHost({
  'profile.list': () => profiles,
  'usage.samples': () => [sample('five_hour', 40, NOW - 4 * H), sample('five_hour', 82, NOW)],
  'usage.daily': () => [{ day: day(new Date()), cli: 'claude', pool: null, accountId: 'key', model: null, fast: null, turns: 3, inTotal: 1, cacheRead: null, cacheWrite: null, out: 1, reasoning: null, costCliUsd: 4.5, costEstimatedUsd: null, unpricedTurns: 0 }],
  'usage.eaters': () => ({ rows: [
    { sessionId: 's1', accountId: 'personal', cli: 'claude', turns: 4, tokens: 120_000, costUsd: null, sharePercent: 8.2, lastTs: NOW },
    { sessionId: 's2', accountId: 'key', cli: 'claude', turns: 1, tokens: null, costUsd: 4.5, sharePercent: null, lastTs: NOW },
  ], unassigned: [{ accountId: 'personal', percent: 3 }] }),
  'time.summary': () => null as never,
  'usage.recheck': () => [],
});
const state = { state: { view: 'settings' as const, settingsSection: 'usage' as const, profiles, sessions: { s1: makeSession({ id: 's1', title: 'Phone alerts' }) } } };

beforeEach(() => { usePrefs.setState(sanitizePrefs({})); lab('on'); useAccountMeta.setState({ details: {}, usage: { personal: usage }, loaded: true }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); });

describe('Usage page (IDX-747 P4)', () => {
  it('one card per account: plan windows with pace and an estimated projection, a failed check keeps the figures and says why', async () => {
    renderWithIdx(<SettingsView />, { ...state, client: host() });
    const card = await waitFor(() => document.querySelector('[data-usage-card="personal"]') as HTMLElement);
    expect(card).toHaveAttribute('data-kind', 'plan');
    const five = card.querySelector('[data-usage-window="five_hour"]') as HTMLElement;
    expect(within(five).getByText('82%')).toBeInTheDocument();
    await waitFor(() => expect(within(five).getByTestId('usage-projection')).toHaveTextContent(/At this pace: limit about/));
    expect(within(five).getByTestId('usage-projection')).toHaveTextContent(C.estimated);
    expect(within(card).getByTestId('usage-failed')).toHaveTextContent('Claude asked for a pause.');
    expect(within(card).getByTestId('usage-failed')).toHaveTextContent('last figures are kept');
    expect(card.querySelector('[data-testid=usage-no-five-hour]')).toBeNull();
  });
  it('a weekly report with no 5-hour window says so, Gemini names the command, and a Grok plan percent is the line', async () => {
    const grok = makeProfile({ id: 'grok', label: 'Grok work', provider: 'grok', kind: 'grok-default' });
    useAccountMeta.setState({
      usage: {
        personal: { ...usage, windows: [{ id: 'seven_day', percent: 40, resetsAt: NOW + 3 * 24 * H }] },
        grok: { accountId: 'grok', updatedAt: NOW, windows: [{ id: 'weekly', percent: 79, resetsAt: NOW + 3 * 24 * H }], check: { at: NOW, source: 'sdk-usage', basis: 'measured', ok: true } },
      },
      loaded: true,
    });
    const client = host();
    client.handlers['profile.list'] = () => [...profiles, grok];
    renderWithIdx(<SettingsView />, { state: { ...state.state, profiles: [...profiles, grok] }, client });
    const card = await waitFor(() => document.querySelector('[data-usage-card="personal"]') as HTMLElement);
    expect(within(card).getByTestId('usage-no-five-hour')).toHaveTextContent('No 5-hour window reported');
    const g = await waitFor(() => document.querySelector('[data-usage-card="grok"]') as HTMLElement);
    expect(g).toHaveTextContent('79%');
    expect(g).not.toHaveTextContent('usage-no-five-hour');
    const gemini = await waitFor(() => document.querySelector('[data-usage-card="gemini"]') as HTMLElement);
    expect(gemini).toHaveTextContent(USAGE_ABSENT.notReported);
    expect(gemini).not.toHaveTextContent('Run:');
    expect(document.querySelector('[data-testid=usage-readers-note]')).toBeTruthy();
  });
  it('an account added after the window started shows on this page', async () => {
    const added = makeProfile({ id: 'added', label: 'Added key', kind: 'claude-api-key', metered: true });
    const client = host();
    client.handlers['profile.list'] = () => [...profiles, added];
    renderWithIdx(<SettingsView />, { state: { ...state.state, profiles: profiles.filter((p) => p.id !== 'key') }, client });
    expect(await screen.findByText('Added key')).toBeInTheDocument();
    expect(document.querySelector('[data-usage-card="added"] [data-usage-credit] input')).not.toBeNull();
  });
  it('a CLI that reports no limit says so (never 0%); a key-billed account shows spend and asks for a start balance', async () => {
    renderWithIdx(<SettingsView />, { ...state, client: host() });
    const g = await waitFor(() => document.querySelector('[data-usage-card="gemini"]') as HTMLElement);
    expect(g).toHaveTextContent(USAGE_ABSENT.notReported);
    expect(g).not.toHaveTextContent('Run:');
    expect(g).not.toHaveTextContent('check failed');
    expect(g).not.toHaveTextContent('0%');
    const k = document.querySelector('[data-usage-card="key"]') as HTMLElement;
    await waitFor(() => expect(within(k).getAllByText('$4.50', { selector: 'b' })).toHaveLength(2));
    expect(within(k).getByLabelText(C.creditInput)).toBeInTheDocument();
  });
  it('credit left is Estimated: start balance minus the cost reported since it was set', async () => {
    usePrefs.setState({ usageCredit: { key: { amount: 20, since: Date.now() - 60_000 } } });
    renderWithIdx(<SettingsView />, { ...state, client: host() });
    const k = await waitFor(() => document.querySelector('[data-usage-card="key"]') as HTMLElement);
    await waitFor(() => expect(within(k).getByText('$15.50')).toBeInTheDocument());
    expect(k.querySelector('[data-usage-credit] [data-usage-tag="estimated"]')).not.toBeNull();
  });
  it('what used it: chats by share, unknown tokens/shares read Not reported, unassigned stretch is named', async () => {
    renderWithIdx(<SettingsView />, { ...state, client: host() });
    const row = (await screen.findByText('Phone alerts')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('8.2%');
    expect(row).toHaveTextContent(C.plan);
    const second = document.querySelector('[data-eater="s2"]') as HTMLElement;
    expect(second).toHaveTextContent(C.deletedChat);
    expect(second.querySelector(`[title="${C.notReported}"]`)).not.toBeNull();
    expect(screen.getByTestId('usage-unassigned')).toHaveTextContent('3% of the week');
  });
  it('a card whose name is the CLI name does not repeat it, and a blank name does not start with a verb', async () => {
    const anti = makeProfile({ id: 'agy', label: 'Antigravity', kind: 'antigravity-default' });
    const client = host();
    client.handlers['profile.list'] = () => [anti];
    renderWithIdx(<SettingsView />, { state: { ...state.state, profiles: [anti] }, client });
    const line = await waitFor(() => document.querySelector('[data-usage-unread]') as HTMLElement);
    expect(document.querySelector('[data-usage-card="agy"]')).toBeNull();
    expect(line).toHaveTextContent(C.neverRead);
    expect(line).toHaveTextContent('Antigravity');
  });
  it('a card that has never been read says that once', async () => {
    useAccountMeta.setState({ usage: {}, loaded: true });
    renderWithIdx(<SettingsView />, { ...state, client: host() });
    const line = await waitFor(() => document.querySelector('[data-usage-unread]') as HTMLElement);
    expect(line).toHaveTextContent(C.neverRead);
    expect(document.querySelector('[data-usage-card="personal"]')).toBeNull();
    expect(document.querySelector('[data-testid="usage-checked"]')).toBeNull();
  });
  it('a failed check with no figures is one line, and the time matches the bar', async () => {
    useAccountMeta.setState({
      usage: { personal: { accountId: 'personal', updatedAt: NOW - 3_600_000, windows: [], check: { at: NOW - 20_000, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'timeout', message: 'Claude did not answer in time.' } } } },
      loaded: true,
    });
    renderWithIdx(<SettingsView />, { ...state, client: host() });
    const card = await waitFor(() => document.querySelector('[data-usage-card="personal"]') as HTMLElement);
    expect(within(card).getByTestId('usage-failed')).toHaveTextContent(C.cannotRead('Claude did not answer in time.'));
    expect(card).not.toHaveTextContent('last figures are kept');
    expect(card).not.toHaveTextContent(C.neverRead);
    expect(within(card).getByTestId('usage-checked')).toHaveTextContent('Checked just now');
  });
  it('Usage is a tab under Accounts & CLIs, still there when a snapshot says Off', async () => {
    lab('off');
    const { user } = renderWithIdx(<><SettingsNav /><SettingsView /></>, { ...state, client: host() });
    expect(screen.queryByRole('button', { name: C.section })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Accounts & CLIs' }));
    expect(screen.getByRole('tab', { name: C.section })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: C.section }));
    expect(await screen.findByRole('heading', { name: C.title })).toBeInTheDocument();
  });
});
