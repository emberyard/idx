import { watchConnection } from '../store/resync';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USAGE_ACTIVITY } from '#config';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { ActivityQuery, ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import type { UsageLedgerActivity, UsageLedgerActivityParams } from '@idx/protocol/schemas';
import type { ScheduledJob } from '@idx/protocol/scheduled';
import { summarizeSpans } from '@idx/protocol/time-ledger';
import { useAccountMeta } from '../accounts/meta';
import type { AccountUsage } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { ActivityPage } from './ActivityPage';
import { InboxLimitsLine } from './InboxLimitsLine';

const C = USAGE_ACTIVITY.page.copy;
const HOUR = 3_600_000;
const NOW = Date.now();

const totals = (o: Partial<ActivityTotals> = {}): ActivityTotals => ({ turns: 10, chats: 3, inTotal: 9000, cacheRead: null, cacheWrite: null, out: 4000, reasoning: null, costCliUsd: 6.4, unpricedTurns: 0, durationMs: 600_000, errorChats: 0, ...o });
const row = (key: string, label: string | null, o: Partial<ActivityRow> = {}): ActivityRow => ({ ...totals(), key, label, lastTs: NOW - HOUR, ...o });

const profiles = [
  makeProfile({ id: 'light', label: 'Claude Light', kind: 'claude-default' }),
  makeProfile({ id: 'max', label: 'Claude Max', kind: 'claude-subscription' }),
  makeProfile({ id: 'work', label: 'Claude Work', kind: 'claude-subscription' }),
  makeProfile({ id: 'api', label: 'API key', kind: 'claude-api-key' }),
  makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
];
const usageOf = (id: string, week: number, resets: number, extra: Partial<AccountUsage['windows'][number]> = {}): AccountUsage => ({
  accountId: id, updatedAt: NOW - 2 * 60_000,
  windows: [{ id: 'five_hour', percent: 30, resetsAt: NOW + 2 * HOUR }, { id: 'seven_day', percent: week, resetsAt: resets, ...extra }],
});
const seedAccounts = (): void => {
  useAccountMeta.setState({
    loaded: true, details: {},
    usage: {
      light: usageOf('light', 22, NOW + 3 * 24 * HOUR),
      max: usageOf('max', 91, NOW + 2 * 24 * HOUR + 4 * HOUR),
      work: usageOf('work', 100, NOW + HOUR + 5 * 60_000, { status: 'rejected' }),
    },
  });
};

const result = (o: Partial<ActivityResult> = {}): ActivityResult => ({
  rows: [row('claude', 'claude', { costCliUsd: 4, chats: 2 }), row('gemini', 'gemini', { costCliUsd: 1.3, chats: 1 }), row('grok', 'grok', { costCliUsd: null, out: null, durationMs: null, chats: 1 })],
  rowCount: 3, totals: totals({ costCliUsd: 5.3, turns: 30, chats: 4 }), previous: totals({ costCliUsd: 5 }),
  days: [{ day: new Date(NOW).toISOString().slice(0, 10), cli: 'claude', out: 10, turns: 3, costCliUsd: 4 }],
  options: { cli: ['claude', 'gemini', 'grok'], project: [{ id: 'p1', name: 'idx' }], model: ['m1'] },
  coverage: { rows: 30, since: '2026-10-01', imported: 0 }, ...o,
});
/** ticket 1595: the Usage tab reads ONE method over the per-reply record; its answer is the same shape plus what the record covers. */
const led = (r: ActivityResult, ledger: Partial<UsageLedgerActivity['ledger']> = {}): UsageLedgerActivity => ({
  ...r, previous: null,
  ledger: { from: 0, to: 0, firstRowAt: null, coveredFrom: null, coveredTo: null, notRecordedBefore: null, notReportedBy: [], planReplies: 5, meteredReplies: 0, older: null, priceVersion: 'x', generatedAt: 0, truncated: false, ...ledger },
});
const asQuery = (p: UsageLedgerActivityParams): ActivityQuery => ({ sinceMs: p.from, untilMs: p.to, groupBy: p.groupBy, ...(p.scope ? { scope: p.scope } : {}) });
const chatRows = (): ActivityRow[] => [
  row('s1', 'Fix the checkout', { projectId: 'p1', projectName: 'idx', cli: 'claude', status: 'done', costCliUsd: 3.1 }),
  row('s2', 'Write the release note', { projectId: 'p1', projectName: 'idx', cli: 'gemini', status: 'idle', costCliUsd: 2.2 }),
  row('s3', 'Grok run', { projectId: 'p1', projectName: 'idx', cli: 'grok', status: 'idle', costCliUsd: null, out: null, durationMs: null }),
];
const summary = (from: number, to: number) => summarizeSpans([{ id: 't1', kind: 'focus', start: from + HOUR, end: from + 2 * HOUR, projectId: 'p1', sessionId: 's1', cli: 'claude', ticketKey: null, windowId: null, basis: 'exact', cause: null, endCause: null, closedByRestart: false }], { from, to, now: Math.min(to, NOW), since: from, enabled: true });

const job = (o: Partial<ScheduledJob> = {}): ScheduledJob => ({ key: 'j1', kind: 'cron', jobId: 'job1', prompt: 'check the build and report', recurring: true, cron: '*/10 * * * *', createdAt: NOW - HOUR, nextAt: NOW + 14 * 60_000, ...o });

type Handlers = Parameters<typeof createFakeHost>[0];
const host = (extra: Handlers = {}, queries: ActivityQuery[] = []) => createFakeHost({
  'usage.status': () => ({ enabled: true, rows: 30, since: null }),
  'usage.messages.activity': (p) => { const q = asQuery(p); queries.push(q); return led(q.groupBy === 'chat' ? result({ rows: chatRows(), rowCount: 3 }) : result({ rows: q.groupBy === 'account' ? [row('max', 'Claude Max', { costCliUsd: 4 }), row('light', 'Claude Light', { costCliUsd: 2.4 })] : result().rows })); },
  'usage.daily': () => [],
  'time.summary': (p) => summary(p.from, p.to),
  'schedule.list': () => ({ items: [{ sessionId: 's1', projectId: 'p1', job: job() }, { sessionId: 's2', projectId: 'p1', job: job({ key: 'j2', kind: 'wakeup', jobId: null, recurring: false, prompt: 'look again', nextAt: NOW + 3 * 60_000 }) }] }),
  ...extra,
});
const state = { view: 'activity' as const, profiles, sessions: { s1: makeSession({ id: 's1', title: 'Fix the checkout', profileId: 'max' }), s2: makeSession({ id: 's2', title: 'Write the release note', profileId: 'work', status: 'working' }) }, projects: { p1: makeProject({ id: 'p1', name: 'idx' }) } };

beforeEach(() => { window.localStorage.clear(); usePrefs.setState(sanitizePrefs({})); seedAccounts(); });
afterEach(() => { useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); });

const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-testid=activity-limit-card]')];

describe('Activity page: Scheduled opens from its header (the sidebar footer has no Scheduled icon)', () => {
  it('the header names Scheduled and opens the schedules page', async () => {
    const { user, store } = renderWithIdx(<ActivityPage />, { client: host(), state });
    const link = screen.getByTestId('activity-open-scheduled');
    expect(link).toHaveAccessibleName('Scheduled');
    await user.click(link);
    expect(store.getState().view).toBe('scheduled');
  });
});


const T = ACTIVITY_TABS;
const tabs = (): string[] => screen.getAllByRole('tab').map((t) => t.textContent ?? '');
const openTab = (id: string): void => window.localStorage.setItem(T.storageKey, id);
const last7 = (): HTMLElement => screen.getByTestId('activity-range');

describe('ticket 1602: Activity is three tabs', () => {
  it('Usage, Limits, Time as a tablist; Usage is open by default; the open tab is remembered; Scheduled keeps its header link', async () => {
    const { user, unmount } = renderWithIdx(<ActivityPage />, { client: host(), state });
    expect(screen.getByRole('tablist', { name: T.tabsLabel })).toBeInTheDocument();
    expect(tabs()).toEqual(['Usage', 'Limits', 'Time']);
    expect(screen.getByRole('tab', { name: 'Usage' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('activity-open-scheduled')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Limits' }));
    expect(screen.getByRole('tab', { name: 'Limits' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTestId('activity-limits')).toBeInTheDocument();
    unmount();
    renderWithIdx(<ActivityPage />, { client: host(), state });
    expect(screen.getByRole('tab', { name: 'Limits' })).toHaveAttribute('aria-selected', 'true');
  });
  it('opening Activity at Time lands on the Time tab', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state: { ...state, activityRegion: 'time' } });
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Time' })).toHaveAttribute('aria-selected', 'true'));
    expect(await screen.findByTestId('activity-time')).toBeInTheDocument();
  });
});

describe('ticket 1806: one control style per level on Activity', () => {
  it('the page tabs are one underline tablist and every choice group (range, group by) is the same segmented size (sm; xs would add a text size to the page census)', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    const groups = await screen.findAllByRole('radiogroup');
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(new Set(groups.map((g) => g.getAttribute('data-size')))).toEqual(new Set(['sm']));
  });
});

describe('ticket 1602: the range control', () => {
  it('presets Today, 7 days, 30 days, This month, All time and Custom; the range reads as words that are not cut', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    for (const label of ['Today', '7 days', '30 days', 'This month', 'All time', 'Custom']) expect(within(last7()).getByRole('radio', { name: label })).toBeInTheDocument();
    const words = screen.getByTestId('activity-period').textContent ?? '';
    expect(words).toMatch(/^\d{1,2} [A-Z][a-z]{2} – \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(screen.getByTestId('activity-period').className).toMatch(/whitespace-nowrap/);
  });
  it('All time asks from the first record and says since when', async () => {
    const queries: ActivityQuery[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.status': () => ({ enabled: true, rows: 30, since: '2026-09-12' }) }, queries), state });
    await user.click(within(last7()).getByRole('radio', { name: 'All time' }));
    expect(await screen.findByTestId('activity-since')).toHaveTextContent('since 12 Sep 2026');
    await waitFor(() => expect(queries.some((q) => q.sinceMs === new Date(2026, 8, 12).getTime())).toBe(true));
  });
  it('This month starts on the 1st', async () => {
    const queries: ActivityQuery[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({}, queries), state });
    await user.click(within(last7()).getByRole('radio', { name: 'This month' }));
    const d = new Date();
    await waitFor(() => expect(queries.some((q) => q.sinceMs === new Date(d.getFullYear(), d.getMonth(), 1).getTime())).toBe(true));
  });
  it('Custom opens one calendar with presets and Apply / Cancel; Cancel changes nothing, Apply takes the typed days; Esc closes', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host(), state });
    await user.click(within(last7()).getByRole('radio', { name: 'Custom' }));
    expect(await screen.findByTestId('range-apply')).toBeInTheDocument();
    expect(screen.getByTestId('range-popover-thisMonth')).toBeInTheDocument();
    await user.click(screen.getByTestId('range-cancel'));
    await waitFor(() => expect(screen.queryByTestId('range-apply')).toBeNull());
    await user.click(screen.getByTestId('activity-period'));
    const from = await screen.findByRole('textbox', { name: 'From' });
    await user.clear(from);
    await user.type(from, '2 Nov 2026');
    const to = screen.getByRole('textbox', { name: 'To' });
    await user.clear(to);
    await user.type(to, '3 Nov 2026');
    await user.click(screen.getByTestId('range-apply'));
    await waitFor(() => expect(screen.getByTestId('activity-period')).toHaveTextContent('2 Nov – 3 Nov 2026'));
    await user.click(screen.getByTestId('activity-period'));
    await screen.findByTestId('range-apply');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('range-apply')).toBeNull());
  });
});

describe('ticket 1602: the Usage tab', () => {
  it('four numbers in order, output tokens first and cost last, with the list-price words when an account is on a plan', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const nums = await screen.findByTestId('activity-numbers');
    await waitFor(() => expect(within(nums).getByTestId('activity-number-replies')).toHaveTextContent('30'));
    const order = [...nums.querySelectorAll('[data-testid^="activity-number-"]')].map((e) => e.getAttribute('data-testid'));
    expect(order).toEqual(['activity-number-out', 'activity-number-replies', 'activity-number-chats', 'activity-number-cost']);
    await waitFor(() => expect(screen.getByTestId('activity-cost-note')).toHaveTextContent('list-price estimate · not billed on a plan'));
  });
  it('the table is by account first; columns are name, replies, tokens read, tokens written, from cache, estimate; each row has a thin bar; the totals row says what it leaves out', async () => {
    const queries: ActivityQuery[] = [];
    const three = [row('max', 'Claude Max', { costCliUsd: 4 }), row('light', 'Claude Light', { costCliUsd: 1 }), row('work', 'Claude Work', { costCliUsd: 1 })];
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': (p) => { queries.push(asQuery(p)); return led(result({ rows: three, rowCount: 3 })); } }), state });
    const table = await screen.findByTestId('activity-breakdown-table');
    await waitFor(() => expect(queries.some((q) => q.groupBy === 'account')).toBe(true));
    expect([...table.querySelectorAll('[role=columnheader]')].map((e) => e.textContent?.trim())).toEqual(['Account', 'Replies', 'Tokens read', 'Tokens written', 'From cache', 'Estimate']);
    expect(table.querySelectorAll('[data-testid=activity-bar]').length).toBeGreaterThan(0);
    expect(screen.getByTestId('activity-total-leaves')).toHaveTextContent('all rows');
  });
  it('the switch offers account, agent, model, project, thread of work and chat; choosing one asks the host for that grouping', async () => {
    const queries: ActivityQuery[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({}, queries), state });
    const group = await screen.findByTestId('activity-group');
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['By account', 'By agent', 'By model', 'By project', 'By thread of work', 'By chat']);
    await user.click(within(group).getByRole('radio', { name: 'By thread of work' }));
    await waitFor(() => expect(queries.some((q) => q.groupBy === 'work')).toBe(true));
    await user.click(within(group).getByRole('radio', { name: 'By chat' }));
    expect(await screen.findByRole('button', { name: /Fix the checkout/ })).toBeInTheDocument();
  });
  it('a thread-of-work breakdown where no chat is linked says so', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': (p) => led(p.groupBy === 'work' ? result({ rows: [row('', null)], rowCount: 1 }) : result()) }), state });
    await user.click(await screen.findByRole('radio', { name: 'By thread of work' }));
    expect(await screen.findByTestId('activity-no-threads')).toBeInTheDocument();
  });
  it('the replies-per-day chart stays under the table; a cost nobody reported is "Not reported", never 0', async () => {
    const localDay = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => led(result({ totals: totals({ costCliUsd: null, turns: 30 }), days: [{ day: localDay(NOW - 24 * HOUR), cli: 'claude', out: 10, turns: 3, costCliUsd: null }, { day: localDay(NOW), cli: 'claude', out: 10, turns: 4, costCliUsd: null }] })) }), state });
    expect(await screen.findByTestId('activity-daily')).toHaveTextContent('Replies per day');
    expect(screen.getByTestId('activity-number-cost')).toHaveTextContent('Not reported');
    expect(screen.getByTestId('activity-number-cost')).not.toHaveTextContent('$0');
    // ticket 1806 (the approved mock): "Not reported" sits at stat size so the four figures line up, muted so it reads as no figure.
    const nr = within(screen.getByTestId('activity-number-cost')).getByTestId('stat-not-reported');
    expect(nr).toHaveClass('type-stat', 'text-muted-foreground');
    expect(nr).not.toHaveClass('text-foreground');
  });
  it('a small Usage record line says how many replies are recorded, when the last live reply and the last file scan were, and how many files are archived (usage.ledgerHealth)', async () => {
    const health = { enabled: true, rows: 12480, bySource: [], byAgent: [], firstRowAt: NOW - 90 * 24 * HOUR, lastLiveRowAt: NOW - 5 * 60_000, lastFileScanAt: NOW - 2 * HOUR, fileScanRunning: false, backfillDone: true, filesRead: 900, linesTooLong: 0, resetRows: 4, archive: { on: true, files: 1204, bytes: 1, capBytes: 2, capReached: false, line: null, lastRunAt: null } };
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.ledgerHealth': () => health as never }), state });
    const line = await screen.findByTestId('ledger-health');
    expect(line).toHaveTextContent('12,480 replies recorded in all');
    expect(line).toHaveTextContent('last live reply');
    expect(line).toHaveTextContent('files scanned');
    expect(line).toHaveTextContent('1,204 files archived');
  });
  it('no Usage record line when the host cannot answer; and one that never scanned says so', async () => {
    const { unmount } = renderWithIdx(<ActivityPage />, { client: host(), state });
    await screen.findByTestId('activity-breakdown-table');
    expect(screen.queryByTestId('ledger-health')).toBeNull();
    unmount();
    const health = { enabled: true, rows: 3, bySource: [], byAgent: [], firstRowAt: null, lastLiveRowAt: null, lastFileScanAt: null, fileScanRunning: false, backfillDone: false, filesRead: 0, linesTooLong: 0, resetRows: 0, archive: { on: true, files: 1, bytes: 0, capBytes: 1, capReached: false, line: null, lastRunAt: null } };
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.ledgerHealth': () => health as never }), state });
    expect(await screen.findByTestId('ledger-health')).toHaveTextContent('3 replies recorded in all · no live reply yet · no file scan yet · 1 file archived');
  });
  it('a failed refresh keeps the last figures and says so in one line with Try again; the frame is never empty', async () => {
    let fail = false;
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => { if (fail) throw new Error('boom'); return led(result()); } }), state });
    await screen.findByTestId('activity-breakdown-table');
    fail = true;
    await user.click(within(last7()).getByRole('radio', { name: '30 days' }));
    const line = await screen.findByTestId('activity-usage-status');
    await waitFor(() => expect(line).toHaveAttribute('data-state', 'failed'));
    expect(line).toHaveTextContent('Could not refresh');
    expect(screen.getByTestId('activity-breakdown-table')).toBeInTheDocument();
    expect(screen.getByTestId('activity-number-replies')).toHaveTextContent('30');
    fail = false;
    await user.click(within(line).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByTestId('activity-usage-status')).toHaveAttribute('data-state', 'ready'));
  });
});

describe('ticket 1602: the Limits tab', () => {
  const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-testid=limits-row]')];
  it('one table: accounts grouped by agent; the bar fills with what is used and the figure says "N% used"; resets in; other windows as small bars; state in words', async () => {
    openTab('limits');
    renderWithIdx(<ActivityPage />, { client: host(), state });
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    expect(screen.getByRole('table', { name: 'Account and plan' })).toBeInTheDocument();
    const max = rows().find((r) => r.dataset.account === 'max')!;
    expect(within(max).getByTestId('limits-used')).toHaveTextContent('91% used');
    expect((within(max).getByTestId('limits-meter').querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('91%');
    expect(within(max).getByTestId('limits-resets')).toHaveTextContent(/^2d 4h$/);
    expect(within(max).getAllByTestId('limits-other-window').length).toBe(1);
    expect(within(max).getByTestId('limits-state')).toHaveTextContent('Running low');
    expect(within(max).getByTestId('limits-dot').className).toMatch(/bg-attn/);
    expect(document.body.textContent).not.toMatch(/\d+ more windows?/);
    const work = rows().find((r) => r.dataset.account === 'work')!;
    expect(within(work).getByTestId('limits-state')).toHaveTextContent('Limit reached');
  });
  it('higher plans first inside an agent; "Checked N min ago" and Re-check all sit at the top', async () => {
    openTab('limits');
    useAccountMeta.setState({ details: { light: { plan: 'Pro' } as never, max: { plan: 'Max 20x' } as never, work: { plan: 'Free' } as never } });
    renderWithIdx(<ActivityPage />, { client: host(), state });
    await waitFor(() => expect(rows().length).toBeGreaterThan(2));
    const claude = rows().filter((r) => ['max', 'light', 'work'].includes(r.dataset.account ?? '')).map((r) => r.dataset.account);
    expect(claude).toEqual(['max', 'light', 'work']);
    expect(screen.getByTestId('limits-checked')).toHaveTextContent(/Checked (just now|\d+ min ago)/);
    expect(screen.getByRole('button', { name: /Re-check all/ })).toBeInTheDocument();
  });
  it('accounts with nothing used this week collapse into one line with Show all', async () => {
    openTab('limits');
    useAccountMeta.setState({ usage: { ...useAccountMeta.getState().usage, light: { accountId: 'light', updatedAt: NOW - 60_000, windows: [{ id: 'five_hour', percent: 0, resetsAt: NOW + 2 * HOUR }, { id: 'seven_day', percent: 0, resetsAt: NOW + 3 * 24 * HOUR }] } } });
    const { user } = renderWithIdx(<ActivityPage />, { client: host(), state });
    await waitFor(() => expect(screen.getByTestId('limits-unused')).toHaveTextContent('1 account unused this week'));
    expect(rows().some((r) => r.dataset.account === 'light')).toBe(false);
    await user.click(within(screen.getByTestId('limits-unused')).getByRole('button', { name: 'Show all' }));
    expect(rows().some((r) => r.dataset.account === 'light')).toBe(true);
  });
  it('a pay-per-token account keeps its typed balance: Set balance, the estimate tagged, and exactly one control for it (usageCredit)', async () => {
    openTab('limits');
    const { user } = renderWithIdx(<ActivityPage />, { client: host(), state });
    await waitFor(() => expect(rows().some((r) => r.dataset.account === 'api')).toBe(true));
    const line = await screen.findByTestId('limits-balance');
    expect(document.querySelectorAll('[data-setting-key="usageCredit"]')).toHaveLength(1);
    await user.click(within(line).getByTestId('limits-set-balance'));
    await user.type(await screen.findByRole('textbox', { name: 'Balance in dollars' }), '25');
    await user.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(screen.getByTestId('limits-balance')).toHaveTextContent('Balance you typed $25.00'));
    expect(screen.getByTestId('limits-balance')).toHaveTextContent('Estimated');
  });
  it('a reached account names the chats it stopped, as inferred by IDX', async () => {
    openTab('limits');
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const paused = await screen.findByTestId('limits-paused');
    expect(paused).toHaveAttribute('data-inferred');
    expect(within(paused).getByRole('button', { name: 'Write the release note' })).toBeInTheDocument();
  });
  it('Used before each reset reads the stored history (usage.resets): per account and ended week, "at least N%" from the stored flag, one summary line per account, newest first', async () => {
    openTab('limits');
    const R = (n: number): number => NOW - n * 7 * 24 * HOUR;
    const stored = (accountId: string, n: number, lastPercent: number | null, earlyH: number, atLeast: boolean) => ({ accountId, windowId: 'seven_day', windowStart: R(n) - 7 * 24 * HOUR, resetAt: R(n), lastPercent, lastReadAt: lastPercent === null ? null : R(n) - earlyH * HOUR, readings: 9, atLeast, source: 'live' as const });
    const rows = [stored('max', 1, 95, 0.1, false), stored('max', 2, 62, 5, true), stored('max', 3, 80, 0.5, false), stored('max', 4, null, 0, false)];
    const calls: unknown[] = [];
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.resets': (p) => { calls.push(p); return p.windowId === 'seven_day' ? rows : []; } }), state });
    const section = await screen.findByTestId('reset-history');
    await waitFor(() => expect(within(section).getAllByTestId('reset-history-row')).toHaveLength(3));
    const rowsOf = within(section).getAllByTestId('reset-history-row');
    expect(rowsOf.map((r) => Number(r.getAttribute('data-reset')))).toEqual([R(1), R(2), R(3)]);
    expect(within(rowsOf[0]!).getByTestId('reset-history-used')).toHaveTextContent('95%');
    expect(within(rowsOf[1]!).getByTestId('reset-history-used')).toHaveTextContent('at least 62%');
    expect(within(rowsOf[1]!).getByTestId('reset-history-unused')).toHaveTextContent('38% or less');
    expect(within(section).getByTestId('reset-history-summary')).toHaveTextContent('Claude Max: 79% used on average · 1 week at 90% or more · 1 week under 70%');
    expect(within(section).getByTestId('reset-history-since')).toHaveTextContent('No readings before');
    expect(calls.map((c) => (c as { windowId: string }).windowId).sort()).toEqual(['seven_day', 'weekly']);
  });
  it('with no stored reset the section says so; a failing host keeps the page and shows one line', async () => {
    openTab('limits');
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.resets': () => { throw new Error('nope'); } }), state });
    const status = await screen.findByTestId('reset-history-status');
    await waitFor(() => expect(status).toHaveAttribute('data-state', 'failed'));
    expect(screen.getByTestId('limits-table')).toBeInTheDocument();
  });
});

describe('ticket 1602: the Time tab', () => {
  it('shows the time numbers of the range, never a made-up zero', async () => {
    openTab('time');
    renderWithIdx(<ActivityPage />, { client: host(), state });
    expect(await screen.findByTestId('activity-time')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('[data-time-tile=focus]')).not.toBeNull());
    expect(screen.getByTestId('activity-time-status')).toBeInTheDocument();
  });
  it('a failed refresh keeps the figures with one line', async () => {
    openTab('time');
    let fail = false;
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'time.summary': (p) => { if (fail) throw new Error('x'); return summary(p.from, p.to); } }), state });
    await waitFor(() => expect(document.querySelector('[data-time-tile=focus]')).not.toBeNull());
    fail = true;
    await user.click(within(last7()).getByRole('radio', { name: '30 days' }));
    await waitFor(() => expect(screen.getByTestId('activity-time-status')).toHaveAttribute('data-state', 'failed'));
    expect(document.querySelector('[data-time-tile=focus]')).not.toBeNull();
  });
});

describe('the Inbox line and the footer (ticket 1165)', () => {
  it('the Inbox line is hidden below 80% and shown at 91%, with the account, window, percent and reset', async () => {
    useAccountMeta.setState({ loaded: true, details: {}, usage: { light: usageOf('light', 22, NOW + 3 * 24 * HOUR) } });
    const a = renderWithIdx(<InboxLimitsLine />, { state });
    expect(screen.queryByTestId('inbox-limits-line')).toBeNull();
    a.unmount();
    useAccountMeta.setState({ usage: { max: usageOf('max', 91, NOW + 2 * 24 * HOUR + 4 * HOUR) } });
    const b = renderWithIdx(<InboxLimitsLine />, { state });
    const line = screen.getByTestId('inbox-limits-line');
    // IDX-1602: one quiet line, an amber dot, the share USED (never left) and the reset.
    expect(line).toHaveTextContent('Claude Max 91% used this week · resets');
    expect(line).not.toHaveTextContent('left');
    expect(screen.getByTestId('home-limit-dot').className).toMatch(/bg-attn/);
    await b.user.click(line);
    expect(b.store.getState().view).toBe('activity');
  });
});


describe('ticket 1595: the Usage tab reads the per-reply record, with Lifetime and honest coverage', () => {
  const health = (firstRowAt: number | null) => ({ enabled: true, rows: 5, bySource: [], byAgent: [], firstRowAt, lastLiveRowAt: null, lastFileScanAt: null, fileScanRunning: false, backfillDone: true, filesRead: 0, linesTooLong: 0, resetRows: 0, archive: { on: true, files: 0, bytes: 0, capBytes: 1, capReached: false, line: null, lastRunAt: null } });

  it('every Usage question goes to usage.messages.activity (never the older usage.activity), one call per grouping', async () => {
    const asked: string[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': (p) => { asked.push(p.groupBy); return led(result()); }, 'usage.activity': () => { throw new Error('the older source must not be asked'); } }), state });
    await screen.findByTestId('activity-breakdown-table');
    await user.click(within(screen.getByTestId('activity-group')).getByRole('radio', { name: 'By model' }));
    await waitFor(() => expect(asked).toContain('model'));
    expect(asked.every((g) => ['account', 'cli', 'model', 'project', 'work', 'chat'].includes(g))).toBe(true);
  });

  it('Lifetime sits beside the presets, starts at the first reply of the record, and says since when', async () => {
    const queries: ActivityQuery[] = [];
    const first = new Date(2026, 10, 4, 15).getTime();
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.ledgerHealth': () => health(first) as never }, queries), state });
    expect(within(last7()).getByRole('radio', { name: 'Lifetime' })).toBeInTheDocument();
    await waitFor(() => expect(within(last7()).getByRole('radio', { name: 'Lifetime' })).toBeEnabled());
    await user.click(within(last7()).getByRole('radio', { name: 'Lifetime' }));
    expect(await screen.findByTestId('activity-since')).toHaveTextContent('since 4 Nov 2026');
    await waitFor(() => expect(queries.some((q) => q.sinceMs === new Date(2026, 10, 4).getTime() && q.untilMs !== undefined)).toBe(true));
  });

  it('Lifetime with nothing recorded says so, in words', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.ledgerHealth': () => health(null) as never }), state });
    await user.click(within(last7()).getByRole('radio', { name: 'Lifetime' }));
    expect(await screen.findByTestId('activity-since')).toHaveTextContent('no reply recorded yet');
  });

  it('under the table: the first and last day with a reply, where the record begins, agents that report no tokens; never a 0', async () => {
    const r = led(result(), { coveredFrom: '2026-11-10', coveredTo: '2026-12-02', notRecordedBefore: '2026-11-10', notReportedBy: ['grok', 'cursor'] });
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => r }), state });
    expect(await screen.findByTestId('activity-covered')).toHaveTextContent('Replies recorded: 10 Nov – 2 Dec 2026');
    expect(screen.getByTestId('activity-not-recorded')).toHaveTextContent('Not recorded before 10 Nov 2026');
    expect(screen.getByTestId('activity-not-reported-by')).toHaveTextContent('Not reported by Grok, Cursor');
    expect(screen.queryByTestId('activity-older')).toBeNull();
  });

  it('older data that only the older source holds is its own labelled line and is never added to the figures', async () => {
    const r = led(result(), { notRecordedBefore: '2026-11-10', older: { until: new Date(2026, 10, 10).getTime(), replies: 120, chats: 9, out: 52_000, estimateUsd: 13.5, agents: ['claude', 'grok'] } });
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => r }), state });
    const line = await screen.findByTestId('activity-older');
    expect(line).toHaveTextContent('Older estimate (may count a reply more than once): 120 replies');
    expect(line).toHaveTextContent('before 10 Nov 2026');
    expect(line).toHaveTextContent('Claude, Grok');
    expect(screen.getByTestId('activity-number-replies')).toHaveTextContent('30'); // the record's own count, unchanged
    expect(screen.getByTestId('activity-total-turns')).toHaveTextContent('30');
  });

  it('cost is always a list-price estimate: "not billed on a plan" when a plan account is in range, plain "list-price estimate" otherwise', async () => {
    const { unmount } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => led(result(), { planReplies: 0, meteredReplies: 4 }) }), state });
    await waitFor(() => expect(screen.getByTestId('activity-cost-note')).toHaveTextContent(/^list-price estimate$/));
    unmount();
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => led(result(), { planReplies: 4 }) }), state });
    await waitFor(() => expect(screen.getByTestId('activity-cost-note')).toHaveTextContent('list-price estimate · not billed on a plan'));
  });

  it('a range with no reply shows the plain "nothing" line and still says where the record begins', async () => {
    const r = led(result({ rows: [], rowCount: 0, totals: totals({ turns: 0, chats: 0, out: null, inTotal: null, costCliUsd: null }), days: [] }), { notRecordedBefore: '2026-11-10' });
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => r }), state });
    expect(await screen.findByTestId('activity-none')).toBeInTheDocument();
    expect(screen.getByTestId('activity-not-recorded')).toHaveTextContent('Not recorded before 10 Nov 2026');
  });
});

describe('IDX-1629: All time counts every record the app knows, and the Whole Mac line says what is and is not counted', () => {
  const health = (firstRowAt: number | null) => ({ enabled: true, rows: 5, bySource: [], byAgent: [], firstRowAt, lastLiveRowAt: null, lastFileScanAt: null, fileScanRunning: false, backfillDone: true, filesRead: 0, linesTooLong: 0, resetRows: 0, archive: { on: true, files: 0, bytes: 0, capBytes: 1, capReached: false, line: null, lastRunAt: null } });
  const macReady = (extra: Record<string, unknown> = {}) => ({ state: 'ready' as const, done: 2760, total: 2760, lastPassAt: NOW, unreadable: [], ...extra });

  it('All time starts at the first reply of the per-reply record when that is older than the first turn the app ran (it used to cut 11 Oct)', async () => {
    const queries: ActivityQuery[] = [];
    const jun = new Date(2026, 5, 23, 10).getTime();
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.status': () => ({ enabled: true, rows: 30, since: '2026-10-11' }), 'usage.ledgerHealth': () => health(jun) as never }, queries), state });
    await waitFor(() => expect(within(last7()).getByRole('radio', { name: 'Lifetime' })).toBeEnabled());
    await user.click(within(last7()).getByRole('radio', { name: 'All time' }));
    expect(await screen.findByTestId('activity-since')).toHaveTextContent('since 23 Jun 2026');
    await waitFor(() => expect(queries.some((q) => q.sinceMs === new Date(2026, 5, 23).getTime())).toBe(true));
  });

  it('Whole Mac: All time reaches the oldest saved chat', async () => {
    const queries: ActivityQuery[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.status': () => ({ enabled: true, rows: 30, since: '2026-10-11' }), 'usage.macStatus': () => macReady({ firstDay: '2026-01-05' }) }, queries), state });
    await waitFor(() => expect(screen.getByTestId('activity-scope-mac')).toBeInTheDocument());
    await user.click(within(last7()).getByRole('radio', { name: 'All time' }));
    expect(await screen.findByTestId('activity-since')).toHaveTextContent('since 5 Jan 2026');
  });

  it('Whole Mac: the saved chats found are listed per agent, the figures say what they count, and agents without tokens are named', async () => {
    const agents = [{ cli: 'grok', chats: 1287, inApp: 0, withTokens: 0 }, { cli: 'claude', chats: 700, inApp: 100, withTokens: 700 }, { cli: 'gemini', chats: 578, inApp: 0, withTokens: 578 }, { cli: 'codex', chats: 33, inApp: 0, withTokens: 0 }];
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => macReady({ total: 2598, agents }) }), state });
    expect(await screen.findByTestId('activity-mac-found')).toHaveTextContent('2,598 saved chats found on this Mac: Grok 1,287, Claude 700, Gemini 578, Codex 33.');
    expect(screen.getByTestId('activity-mac-counted')).toHaveTextContent('The figures count each Claude reply once');
    expect(screen.getByTestId('activity-mac-no-tokens')).toHaveTextContent('1,320 saved chats (Grok, Codex) do not record tokens, so tokens read Not reported for them.');
    expect(screen.getByTestId('activity-mac-notes')).toHaveTextContent('Cursor is not read');
  });

  it('an older host (no per-agent list) keeps the one-line count', async () => {
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => macReady() }), state });
    expect(await screen.findByTestId('activity-mac-ready')).toHaveTextContent('2,760 saved chats counted.');
  });
});

describe('IDX-1575: the page asks again by itself when the connection to the host comes back', () => {
  it('a call that failed while the connection was closed is asked again once it is open; the table returns without a click', async () => {
    let calls = 0;
    const client = host({ 'usage.messages.activity': () => { calls += 1; if (calls === 1) throw new Error('Connection closed'); return led(result()); } });
    watchConnection(client);
    client.setStatus('closed');
    renderWithIdx(<ActivityPage />, { client, state });
    const line = await screen.findByTestId('activity-usage-status');
    await waitFor(() => expect(line).toHaveAttribute('data-state', 'failed'));
    expect(line).toHaveTextContent('Could not refresh');
    expect(calls).toBe(1);
    act(() => { client.setStatus('open'); });
    expect(await screen.findByTestId('activity-breakdown-table')).toBeInTheDocument();
    expect(calls).toBe(2);
    await waitFor(() => expect(screen.getByTestId('activity-usage-status')).toHaveAttribute('data-state', 'ready'));
  });
  it('a second failure after that stays with Try again (no loop)', async () => {
    let calls = 0;
    const client = host({ 'usage.messages.activity': () => { calls += 1; throw new Error('Connection closed'); } });
    watchConnection(client);
    client.setStatus('closed');
    renderWithIdx(<ActivityPage />, { client, state });
    await waitFor(() => expect(screen.getByTestId('activity-usage-status')).toHaveAttribute('data-state', 'failed'));
    act(() => { client.setStatus('open'); });
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(screen.getByTestId('activity-usage-status')).toHaveAttribute('data-state', 'failed'));
    await new Promise((r) => setTimeout(r, 150));
    expect(calls).toBe(2);
    expect(within(screen.getByTestId('activity-usage-status')).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
  it('a failure with the connection open is not asked again by itself', async () => {
    let calls = 0;
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': () => { calls += 1; throw new Error('boom'); } }), state: { ...state, connection: 'open' } });
    await waitFor(() => expect(screen.getByTestId('activity-usage-status')).toHaveAttribute('data-state', 'failed'));
    await new Promise((r) => setTimeout(r, 150));
    expect(calls).toBe(1);
  });
});

describe('Ticket 1674: the By model rows show the model\'s company', () => {
  it('a known model draws its company mark, an unknown one the neutral mark', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.messages.activity': (p) => led(p.groupBy === 'model' ? { ...result(), rows: [row('gpt-5.5', 'gpt-5.5'), row('claude-opus-5', 'claude-opus-5'), row('orb-1', 'orb-1')] } : result()) }), state });
    await screen.findByTestId('activity-breakdown-table');
    await user.click(within(screen.getByTestId('activity-group')).getByRole('radio', { name: 'By model' }));
    const table = await screen.findByTestId('activity-breakdown-table');
    await waitFor(() => expect(table.querySelector('[data-provider-mark="openai"]')).not.toBeNull());
    expect(table.querySelector('[data-provider-mark="anthropic"]')).not.toBeNull();
    expect(table.querySelector('[data-provider-mark="generic"]')).not.toBeNull();
  });
});
