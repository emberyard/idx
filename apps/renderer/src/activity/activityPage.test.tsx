import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LAYOUT, MAC_ACTIVITY, USAGE_ACTIVITY } from '#config';
import type { MacActivityStatus } from '@idx/protocol/observability';
import { usePastChat } from '../recall/pastChat';
import type { ActivityQuery, ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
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
import { sumColumn } from './costModel';
import { resetCostShape } from './CostRegion';
import { tipOf } from '../test/tooltip';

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
  'usage.activity': (q) => { queries.push(q); return q.groupBy === 'chat' ? result({ rows: chatRows(), rowCount: 3 }) : result({ rows: q.groupBy === 'account' ? [row('max', 'Claude Max', { costCliUsd: 4 }), row('light', 'Claude Light', { costCliUsd: 2.4 })] : result().rows }); },
  'usage.daily': () => [],
  'time.summary': (p) => summary(p.from, p.to),
  'schedule.list': () => ({ items: [{ sessionId: 's1', projectId: 'p1', job: job() }, { sessionId: 's2', projectId: 'p1', job: job({ key: 'j2', kind: 'wakeup', jobId: null, recurring: false, prompt: 'look again', nextAt: NOW + 3 * 60_000 }) }] }),
  ...extra,
});
const state = { view: 'activity' as const, profiles, sessions: { s1: makeSession({ id: 's1', title: 'Fix the checkout', profileId: 'max' }), s2: makeSession({ id: 's2', title: 'Write the release note', profileId: 'work', status: 'working' }) }, projects: { p1: makeProject({ id: 'p1', name: 'idx' }) } };

beforeEach(() => { window.localStorage.clear(); usePrefs.setState(sanitizePrefs({})); seedAccounts(); resetCostShape(); });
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

describe('Activity page: limits (ticket 1165)', () => {
  it('shows each account as a card: reached first, then the highest percent, then the metered account; the rest in one muted line', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    expect(screen.getByTestId('activity-page')).toBeInTheDocument();
    await waitFor(() => expect(cards().map((c) => c.dataset.account)).toEqual(['work', 'max', 'light', 'api']));
    expect(cards().map((c) => c.dataset.state)).toEqual(['reached', 'near', 'ok', 'ok']);
    // IDX-1183 r2: the sentence about CLIs that do not report limits is gone.
    expect(screen.queryByTestId('activity-no-limit')).toBeNull();
  });
  it('a reached card says Limit reached (one state word) and when it resets, names the chats it paused, and the 91% card says Running low', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const work = await waitFor(() => { const c = cards().find((x) => x.dataset.account === 'work'); if (!c) throw new Error('no card'); return c; });
    expect(within(work).getAllByTestId('activity-limit-percent')[0]).toHaveTextContent(/^Limit reached$/);
    expect(within(work).getAllByTestId('activity-limit-reached')[0]).toHaveTextContent(/^Resets .* · in 1h 0\dm$/);
    // One state word per row: never "Near" beside "Limit reached"; the bar is a full red track (nothing left).
    expect(within(work).getAllByTestId('activity-limit-percent')[0]!.closest('[data-limit-row]')!.textContent).not.toMatch(/Near|Running low/);
    expect(within(work).getAllByTestId('activity-limit-meter')[0]).toHaveAttribute('data-state', 'reached');
    expect(within(work).getAllByTestId('activity-limit-meter')[0]).toHaveAttribute('data-used', '100');
    expect(within(work).getByRole('button', { name: 'Write the release note' })).toBeInTheDocument();
    // IDX-1183: no CLI reports paused chats; the card says "likely" and says why on hover.
    expect(within(work).getByTestId('activity-limit-paused')).toHaveAttribute('data-inferred');
    expect(within(work).getByTestId('activity-limit-paused')).toHaveAttribute('aria-description', expect.stringContaining('Inferred by IDX'));
    expect(tipOf(within(work).getByTestId('activity-limit-paused'))).toContain('Inferred by IDX');
    const max = cards().find((x) => x.dataset.account === 'max')!;
    expect(max).toHaveTextContent('Running low');
    expect(within(max).getAllByTestId('activity-limit-percent')[0]).toHaveTextContent('9% left');
    // The fill is what is USED (91%), the same direction as Details.
    expect((within(max).getAllByTestId('activity-limit-meter')[0]!.querySelector('[data-limit-fill]') as HTMLElement).style.width).toBe('91%');
  });
  it('the reset line gives a local clock time and the countdown', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const max = await waitFor(() => { const c = cards().find((x) => x.dataset.account === 'max'); if (!c) throw new Error('no card'); return c; });
    const line = within(max).getAllByTestId('activity-limit-resets').map((e) => e.textContent).join('|');
    expect(line).toMatch(/Resets (Today|Tomorrow|Mon|Tue|Wed|Thu|Fri|Sat|Sun)[ \d\w]* \d\d:\d\d · in 2d 4h/);
  });
  it('limits are drawn before usage.activity answers (the host call is held)', async () => {
    let release: (r: ActivityResult) => void = () => undefined;
    const held = new Promise<ActivityResult>((r) => { release = r; });
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.activity': () => held }), state });
    await waitFor(() => expect(cards().length).toBe(4));
    expect(screen.queryByTestId('activity-headline')).toBeNull();
    await act(async () => { release(result({ rows: chatRows() })); await held; });
    expect(await screen.findByTestId('activity-headline')).toBeInTheDocument();
  });
  it('a metered account shows the spend the agent reported and says "Not reported" where there is none, never $0', async () => {
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.daily': () => [] }), state });
    const api = await waitFor(() => { const c = cards().find((x) => x.dataset.account === 'api'); if (!c) throw new Error('no card'); return c; });
    const dl = within(api).getByTestId('activity-metered');
    expect(within(dl).getAllByText('Not reported')).toHaveLength(2);
    expect(dl).not.toHaveTextContent('$0');
  });
  it('no reporting account: one plain line', async () => {
    useAccountMeta.setState({ loaded: true, usage: {}, details: {} });
    renderWithIdx(<ActivityPage />, { client: host(), state: { ...state, profiles: [] } });
    expect(await screen.findByTestId('activity-limits-none')).toHaveTextContent(C.limits.none);
  });
});

describe('ticket 1352: Limits keeps one height while it loads, when it lands and when it fails', () => {
  it('loading and "none" sit in the same reserved one-card-row box, so Time below never moves', async () => {
    useAccountMeta.setState({ loaded: false, usage: {}, details: {} });
    renderWithIdx(<ActivityPage />, { client: host(), state: { ...state, profiles: [] } });
    const body = screen.getByTestId('activity-limits-body');
    expect(body).toHaveClass('min-h-36');
    expect(body.querySelector('[aria-busy]')).toHaveClass('h-36', 'overflow-hidden');
    act(() => { useAccountMeta.setState({ loaded: true }); });
    const none = await screen.findByTestId('activity-limits-none');
    expect(none.closest('[data-testid=activity-limits-body]')).toBe(screen.getByTestId('activity-limits-body'));
    expect(screen.getByTestId('activity-limits-body')).toHaveClass('min-h-36');
  });
});

describe('ticket 1352: Time does not move when an empty Cost answer lands', () => {
  it('after an answer with nothing to cost, the next visit draws no "Loading…" cost card that would vanish', async () => {
    const empty = () => result({ rows: [], totals: totals({ turns: 0, chats: 0, costCliUsd: null }), coverage: { rows: 0 } } as never);
    const first = renderWithIdx(<ActivityPage />, { client: host({ 'usage.activity': empty }), state });
    await waitFor(() => expect(screen.getByTestId('activity-time')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId('activity-cost')).toBeNull());
    first.unmount();
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.activity': () => new Promise<ActivityResult>(() => undefined) }), state });
    expect(screen.queryByTestId('activity-cost')).toBeNull();
  });
});

describe('Activity page: cost (ticket 1165)', () => {
  it('headline, by agent, and a Breakdown by chat; a figure no reply reported is "Not reported"', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    expect(await screen.findByTestId('activity-headline-cost')).toHaveTextContent('$5.30');
    expect(screen.getByTestId('activity-headline')).toHaveTextContent('30 replies · 4 chats');
    expect(screen.getByTestId('activity-change')).toHaveTextContent('+6% vs the period before');
    const byCli = await screen.findByTestId('activity-by-cli');
    const grok = byCli.querySelector('[data-cli=grok]') as HTMLElement;
    expect(grok).toHaveTextContent('Not reported');
    expect(grok).not.toHaveTextContent('$0');
    const breakdown = await screen.findByTestId('activity-breakdown-table');
    expect(within(breakdown).getByText('Fix the checkout')).toBeInTheDocument();
    expect(within(breakdown).getByText('idx · Claude')).toBeInTheDocument();
    expect(breakdown.querySelector('[data-row-key=s3]')).toHaveTextContent('Not reported');
  });
  it('the Breakdown time column is the replies\' own clock, named so it is not mistaken for the Time card\'s agent time', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const breakdown = await screen.findByTestId('activity-breakdown-table');
    expect(within(breakdown).getByText('Agent reply time')).toBeInTheDocument();
    expect(within(breakdown).queryByText(/^(Reply )?[Tt]ime$/)).toBeNull();
    // the hover says who measured it, so it is not mistaken for the Time card's "Agents working"
    expect(within(breakdown).getByText('Agent reply time').closest('button')).not.toBeNull();
    expect(C.cost.timeNote).toContain('Measured by the agent');
    expect(C.cost.timeNote).toContain('IDX');
  });
  it('totals equal the sum of their rows (by agent and Breakdown)', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const cell = (r: Element, i: number): string => r.querySelectorAll('[role=cell]')[i]?.textContent ?? '';
    const usd = (t: string): number | null => (t.startsWith('$') ? Number(t.slice(1).replace('*', '')) : null);
    const cli = await screen.findByTestId('activity-by-cli-table');
    const cliSum = [...cli.querySelectorAll('[data-cli]')].map((r) => usd(cell(r, 5))).reduce<number>((n, v) => n + (v ?? 0), 0);
    expect(usd(within(screen.getByTestId('activity-by-cli-total')).getByText(/\$/).textContent ?? '')).toBeCloseTo(cliSum);
    const table = await screen.findByTestId('activity-breakdown-table');
    const sum = [...table.querySelectorAll('[data-row-key]')].map((r) => usd(cell(r, 4))).reduce<number>((n, v) => n + (v ?? 0), 0);
    expect(usd(screen.getByTestId('activity-total-cost').textContent ?? '')).toBeCloseTo(sum);
    expect(sumColumn(chatRows(), (r) => r.costCliUsd)).toBeCloseTo(5.3);
    expect(sumColumn(result().rows, (r) => r.costCliUsd)).toBeCloseTo(result().totals.costCliUsd!);
    expect(sumColumn([row('a', 'a', { costCliUsd: null })], (r) => r.costCliUsd)).toBeNull();
  });
  it('switching the Breakdown to Account asks for groupBy account', async () => {
    const queries: ActivityQuery[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({}, queries), state });
    await screen.findByTestId('activity-breakdown-table');
    await user.click(within(screen.getByTestId('activity-group')).getByRole('radio', { name: 'Account' }));
    await waitFor(() => expect(queries.some((q) => q.groupBy === 'account')).toBe(true));
    const table = await screen.findByTestId('activity-breakdown-table');
    await waitFor(() => expect(within(table).getByText('Claude Max')).toBeInTheDocument());
  });
  it('the default range is 7 days; Today and 30 days change the query', async () => {
    const queries: ActivityQuery[] = [];
    const { user } = renderWithIdx(<ActivityPage />, { client: host({}, queries), state });
    await screen.findByTestId('activity-breakdown-table');
    expect(screen.getByRole('radio', { name: '7 days', checked: true })).toBeInTheDocument();
    const week = queries.at(-1)!;
    await user.click(screen.getByRole('radio', { name: 'Today' }));
    await waitFor(() => expect(queries.at(-1)!.sinceMs).toBeGreaterThan(week.sinceMs));
    await user.click(screen.getByRole('radio', { name: '30 days' }));
    await waitFor(() => expect(queries.at(-1)!.sinceMs).toBeLessThan(week.sinceMs));
  });
  it('sorting a column puts a row with no figure last in both directions', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host(), state });
    const table = await screen.findByTestId('activity-breakdown-table');
    const order = (): string[] => [...table.querySelectorAll('[data-row-key]')].map((r) => (r as HTMLElement).dataset.rowKey!);
    await user.click(within(table).getByRole('button', { name: 'Cost' })); // desc was the default: this flips to asc
    expect(order()).toEqual(['s2', 's1', 's3']);
    await user.click(within(table).getByRole('button', { name: 'Cost' }));
    expect(order()).toEqual(['s1', 's2', 's3']);
  });
  it('a long list is windowed: only part of 500 rows is in the DOM', async () => {
    const many = Array.from({ length: 500 }, (_, i) => row(`c${i}`, `Chat ${i}`, { projectId: 'p1', projectName: 'idx', cli: 'claude', status: 'idle', costCliUsd: i }));
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.activity': () => result({ rows: many, rowCount: 500, totals: totals({ turns: 5000, chats: 500, costCliUsd: 124750 }) }) }), state });
    await user.click(await screen.findByTestId('activity-show-more'));
    const list = (await screen.findByTestId('activity-breakdown-table')).querySelector('[data-virtual]') as HTMLElement;
    expect(Number(list.dataset.total)).toBe(500);
    expect(Number(list.dataset.rendered)).toBeLessThan(100);
  });
  it('empty, recording off and a failing call each say so inside their own region; the others stay', async () => {
    const empty = renderWithIdx(<ActivityPage />, { client: host({ 'usage.activity': () => result({ rows: [], rowCount: 0, totals: totals({ turns: 0, chats: 0, costCliUsd: null, out: null, durationMs: null }), previous: null, days: [], coverage: { rows: 0, since: null, imported: 0 } }) }), state });
    // IDX-1183 r2: an empty Cost card is not drawn.
    await waitFor(() => expect(screen.queryByTestId('activity-cost')).toBeNull());
    empty.unmount();
    const off = renderWithIdx(<ActivityPage />, { client: host({ 'usage.status': () => ({ enabled: false, rows: 0, since: null }) }), state });
    expect(await screen.findByTestId('activity-ledger-off')).toHaveTextContent(C.cost.recordingOff);
    off.unmount();
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.activity': () => { throw new Error('ledger down'); } }), state });
    expect(await screen.findByTestId('activity-cost-error')).toHaveTextContent('ledger down');
    // the failing region did not blank the others
    expect(cards().length).toBe(4);
    expect(await screen.findAllByTestId('activity-scheduled-row')).toHaveLength(2);
    expect(await screen.findByTestId('activity-time')).toBeInTheDocument();
  });
  it('a failing time call shows its error in the Time region only', async () => {
    renderWithIdx(<ActivityPage />, { client: host({ 'time.summary': () => { throw new Error('time down'); } }), state });
    expect(await screen.findByTestId('activity-headline-cost')).toBeInTheDocument();
    expect(await within(screen.getByTestId('activity-time')).findByRole('alert')).toHaveTextContent('time down');
    expect(screen.getByTestId('activity-scheduled')).toBeInTheDocument();
  });
});

describe('Activity page: scheduled and time (ticket 1165)', () => {
  it('lists the tasks soonest first with the next run, and Cancel asks first, then sends exactly one cancel', async () => {
    const h = host();
    const { user } = renderWithIdx(<ActivityPage />, { client: h, state });
    const rows = await screen.findAllByTestId('activity-scheduled-row');
    expect(rows.map((r) => r.dataset.kind)).toEqual(['wakeup', 'cron']);
    expect(rows[0]).toHaveTextContent('Write the release note');
    expect(rows[0]).toHaveTextContent('Wake-up · in 3m');
    expect(rows[1]).toHaveTextContent('Repeats · in 14m');
    await user.click(within(rows[1]!).getByRole('button', { name: C.scheduled.cancel }));
    expect(h.calls.filter((c) => c.method === 'session.send')).toHaveLength(0);
    expect(screen.getByTestId('activity-scheduled-confirm')).toHaveTextContent(C.scheduled.cancelAsk);
    await user.click(screen.getByRole('button', { name: C.scheduled.cancelYes }));
    await waitFor(() => expect(h.calls.filter((c) => c.method === 'session.send')).toHaveLength(1));
    expect((h.calls.find((c) => c.method === 'session.send')!.params as { sessionId: string; text: string }).text).toContain('job1');
  });
  it('no tasks: one plain line', async () => {
    renderWithIdx(<ActivityPage />, { client: host({ 'schedule.list': () => ({ items: [] }) }), state });
    await waitFor(() => expect(screen.queryByTestId('activity-scheduled')).toBeNull());
  });
  it('time: tiles for the range, lanes, and totals of a group table equal its rows', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host(), state });
    const tile = await waitFor(() => { const e = document.querySelector('[data-time-tile=focus]'); if (!e) throw new Error('none'); return e as HTMLElement; });
    expect(tile.textContent).toContain('1h 0m');
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!);
    await user.click(screen.getByRole('button', { name: /By project/ }));
    const table = await screen.findByTestId('activity-time-projects');
    expect(table.querySelector('[data-total=focus]')).toHaveTextContent('1h 0m');
    expect(within(table).getAllByRole('cell')[1]).toHaveTextContent('1h 0m');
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

describe('keys that live on Activity (ticket 1165, section 8)', () => {
  it('usageCredit and trackerBaseUrl each have exactly one control here, and the Time folds open', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host(), state });
    await screen.findAllByTestId('activity-limit-card');
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!);
    await user.click(await screen.findByRole('button', { name: C.time.worklog }));
    await waitFor(() => expect(document.querySelectorAll('[data-setting-key="trackerBaseUrl"]')).toHaveLength(1));
    expect(document.querySelectorAll('[data-setting-key="usageCredit"]')).toHaveLength(1);
  });
});

describe('an agent with no plan window', () => {
  it('says there is no plan limit once the app has read it, and does not call that a failed check', async () => {
    useAccountMeta.setState({ loaded: true, details: {}, usage: { gem: { accountId: 'gem', updatedAt: NOW, windows: [], check: { at: NOW, source: 'sdk-usage', basis: 'measured', ok: true } } } });
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const line = await screen.findByTestId('activity-no-plan');
    expect(line).toHaveTextContent('Gemini');
    expect(line).toHaveTextContent(USAGE_ACTIVITY.page.copy.limits.noLimitOne('Gemini'));
    expect(line).not.toHaveTextContent(/check failed/i);
  });
});

describe('IDX-1183: Activity when no cost is reported', () => {
  const noCost = () => host({ 'usage.activity': (q) => result({ rows: [row('claude', 'claude', { costCliUsd: null, chats: 4 })], rowCount: 1, totals: totals({ costCliUsd: null, turns: 4, chats: 4 }), previous: null, days: [{ day: new Date(NOW).toISOString().slice(0, 10), cli: 'claude', out: 10, turns: 4, costCliUsd: null }, { day: new Date(NOW - 86_400_000).toISOString().slice(0, 10), cli: 'claude', out: 5, turns: 2, costCliUsd: null }], ...(q.groupBy === 'chat' ? { rows: chatRows(), rowCount: 3 } : {}) }) });
  it('the Daily chart draws replies per day (the host\'s count) and says so, instead of an empty chart of dashes', async () => {
    renderWithIdx(<ActivityPage />, { client: noCost(), state });
    const daily = await screen.findByTestId('activity-daily');
    expect(within(daily).getByRole('heading', { name: 'Replies per day' })).toBeInTheDocument();
    const today = daily.querySelector<HTMLElement>(`[data-day="${new Date(NOW).toISOString().slice(0, 10)}"]`);
    const fill = today?.querySelector<HTMLElement>('div > div');
    expect(fill?.style.height).toBe('100%');
    expect(within(daily).queryByText('—')).toBeNull();
  });
  it('ticket 1259: replies on one day only is a line saying so, not a chart of empty bars', async () => {
    const oneDay = () => host({ 'usage.activity': () => result({ rows: [row('claude', 'claude', { chats: 1 })], rowCount: 1, totals: totals({ turns: 3, chats: 1 }), previous: null, days: [{ day: new Date(NOW).toISOString().slice(0, 10), cli: 'claude', out: 10, turns: 3, costCliUsd: 1 }] }) });
    renderWithIdx(<ActivityPage />, { client: oneDay(), state });
    expect(await screen.findByTestId('activity-daily-sparse')).toHaveTextContent('one day only');
    expect(screen.queryByTestId('activity-daily')).toBeNull();
    expect(await screen.findByTestId('activity-stat-replies')).toHaveTextContent('3');
  });
  it('a table cell with no cost is a quiet dash that still says "Not reported" to a screen reader and on hover', async () => {
    renderWithIdx(<ActivityPage />, { client: noCost(), state });
    const table = await screen.findByTestId('activity-by-cli-table');
    const cell = within(table).getAllByText('Not reported')[0]!;
    expect(cell.className).toContain('sr-only');
    // ticket 1191: the hover text is the kit tooltip, not a browser title.
    expect(cell.closest('[title]')).toBeNull();
    fireEvent.pointerEnter(cell.parentElement!);
    expect((await screen.findByRole('tooltip', {}, { timeout: 2000 })).textContent).toBe('Not reported');
  });
  it('a failed limit read is not prefixed twice ("Could not read: Could not check")', async () => {
    expect(USAGE_ACTIVITY.page.copy.limits.failed('Could not check. The last figures stay as they were.')).toBe('Could not check. The last figures stay as they were.');
    expect(USAGE_ACTIVITY.page.copy.limits.failed('timed out')).toBe('Could not read: timed out');
  });
  it('Activity is one centred column of the configured width, and its regions sit on the page (ticket 1259 round 2: no box around a region)', async () => {
    renderWithIdx(<ActivityPage />, { client: host(), state });
    const column = await screen.findByTestId('activity-column');
    expect(column.style.maxWidth).toBe(`${LAYOUT.pageColumnBase}px`);
    expect(screen.getByTestId('activity-time').className).not.toContain('bg-card');
    expect(screen.getByTestId('activity-time').querySelector('[data-kit="card"]')).toBeNull();
  });
});

describe('Daily chart axis and series colours (30 days)', () => {
  const stamp = (i: number): string => { const d = new Date(NOW - (29 - i) * 24 * HOUR); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const days = Array.from({ length: 30 }, (_, i) => [
    { day: stamp(i), cli: 'claude', out: 5, turns: 2, costCliUsd: 1 + i / 10 },
    { day: stamp(i), cli: 'codex', out: 5, turns: 1, costCliUsd: 0.5 },
  ]).flat();
  const thirty = () => host({ 'usage.activity': (q) => result({ days, ...(q.groupBy === 'chat' ? { rows: chatRows(), rowCount: 3 } : {}) }) });

  it('the month is its own line under the day, never cut with an ellipsis', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: thirty(), state });
    await user.click(await screen.findByRole('radio', { name: '30 days' }));
    await waitFor(() => expect(document.querySelectorAll('[data-testid=activity-daily] [data-day]')).toHaveLength(30));
    const daily = screen.getByTestId('activity-daily');
    const labels = [...daily.querySelectorAll<HTMLElement>('[data-axis-day], [data-axis-month]')];
    expect(labels.length).toBeGreaterThan(30);
    for (const el of labels) {
      expect(el.className).not.toMatch(/\btruncate\b|text-ellipsis|overflow-hidden/);
      expect(el.textContent ?? '').not.toContain('…');
    }
    const months = [...daily.querySelectorAll<HTMLElement>('[data-axis-month]')];
    expect(months.length).toBeGreaterThanOrEqual(1);
    expect(months.every((m) => /^\p{L}{3,}\.?$/u.test(m.textContent ?? ''))).toBe(true);
    expect(months.every((m) => m.className.includes('whitespace-nowrap'))).toBe(true);
    // the day number is a bare number, so it can never need more room than two digits
    expect([...daily.querySelectorAll<HTMLElement>('[data-axis-day]')].every((d) => /^\d{0,2}$/.test(d.textContent ?? ''))).toBe(true);
  });

  it('each CLI keeps its own colour, and the legend uses the same one', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: thirty(), state });
    await user.click(await screen.findByRole('radio', { name: '30 days' }));
    await waitFor(() => expect(document.querySelectorAll('[data-testid=activity-daily] [data-day]')).toHaveLength(30));
    const daily = screen.getByTestId('activity-daily');
    // ticket 1259 (pages): chart colours are chart roles only. Claude holds series 1; another CLI takes a free series, never Claude's.
    expect(daily.querySelector('i.bg-chart-1')).not.toBeNull();
    expect(daily.querySelector('i.bg-chart-2')).not.toBeNull();
    expect(daily.querySelector('[class*="bg-cli-"]')).toBeNull();
    const bar = daily.querySelector<HTMLElement>(`[data-day="${stamp(5)}"]`)!;
    expect(bar.querySelector('.bg-chart-1')).not.toBeNull();
    expect(bar.querySelector('.bg-chart-2')).not.toBeNull();
    expect(daily.innerHTML).not.toContain('bg-foreground/');
  });
});

describe('Activity page: scope line (IDX-1559)', () => {
  beforeEach(() => { window.localStorage.setItem(USAGE_ACTIVITY.storageKey, JSON.stringify({ scope: 'app' })); });
  const recallStatus = (o: Record<string, unknown>) => ({ enabled: true, state: 'ready' as const, chats: 0, messages: 0, bytes: 0, lastPassAt: null, unreadable: [], ...o });
  it('says the page covers chats run in this app and how many chats the agents saved on this Mac', async () => {
    renderWithIdx(<ActivityPage />, { client: host({ 'recall.status': () => recallStatus({ chats: 1234 }) }), state });
    expect(screen.getByTestId('activity-scope')).toHaveTextContent(C.scope);
    await waitFor(() => expect(screen.getByTestId('activity-scope-saved')).toHaveTextContent(C.scopeSaved(1234)));
    expect(screen.getByTestId('activity-scope-saved').textContent).toBe('1,234 chats are saved on this Mac by the agents themselves.');
  });
  it('shows the scope and no number when the count is unknown (off, still building, zero, or the call fails)', async () => {
    for (const handler of [() => recallStatus({ enabled: false, state: 'off' }), () => recallStatus({ state: 'building', chats: 40 }), () => recallStatus({ chats: 0 }), () => { throw new Error('down'); }]) {
      const { unmount } = renderWithIdx(<ActivityPage />, { client: host({ 'recall.status': handler }), state });
      await waitFor(() => expect(cards().length).toBe(4));
      expect(screen.getByTestId('activity-scope')).toHaveTextContent(C.scope);
      expect(screen.queryByTestId('activity-scope-saved')).toBeNull();
      expect(screen.queryByTestId('activity-scope-open')).toBeNull();
      expect(screen.getByTestId('activity-scope').textContent).not.toMatch(/\d/);
      unmount();
    }
  });
  it('the link opens Projects on the Saved on this Mac tab', async () => {
    const { user, store } = renderWithIdx(<ActivityPage />, { client: host({ 'recall.status': () => recallStatus({ chats: 5 }) }), state });
    await user.click(await screen.findByTestId('activity-scope-open'));
    expect(store.getState().view).toBe('projects');
    expect(store.getState().projectsTab).toBe('past');
  });
});

describe('Activity page: This app | Whole Mac (ticket 1526)', () => {
  const M = MAC_ACTIVITY.copy;
  const status = (o: Partial<MacActivityStatus> = {}): MacActivityStatus => ({ state: 'ready', done: 7981, total: 7981, lastPassAt: NOW, unreadable: [], ...o });
  const macRows = (): ActivityRow[] => [
    row('outside:claude:abc', 'Rename the helpers', { projectId: null, projectName: 'scratch', cli: 'claude', status: null, costCliUsd: null, out: 120, durationMs: null, outside: true, openId: '42' }),
    row('outside:codex:def', null, { projectId: null, projectName: 'scratch', cli: 'codex', status: null, costCliUsd: null, out: null, durationMs: null, outside: true }),
  ];
  it('defaults to Whole Mac, asks for scope mac, and says what the page covers', async () => {
    const queries: ActivityQuery[] = [];
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => status() }, queries), state });
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    expect(queries.every((q) => q.scope === 'mac')).toBe(true);
    expect(screen.getByRole('radio', { name: M.mac })).toBeChecked();
    expect(screen.getByTestId('activity-scope-mac')).toHaveTextContent(M.scopeMac);
    expect(await screen.findByTestId('activity-mac-ready')).toHaveTextContent('7,981 saved chats counted.');
  });
  it('remembers the choice: switching to This app asks for scope app and survives a reload', async () => {
    const queries: ActivityQuery[] = [];
    const { user, unmount } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => status() }, queries), state });
    await user.click(screen.getByRole('radio', { name: M.app }));
    await waitFor(() => expect(queries.some((q) => q.scope === 'app')).toBe(true));
    expect(screen.getByTestId('activity-scope')).toHaveTextContent(C.scope);
    unmount();
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => status() }), state });
    expect(screen.getByRole('radio', { name: M.app })).toBeChecked();
  });
  it('shows reading progress in words while the index runs, and never blocks the figures', async () => {
    renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => status({ state: 'reading', done: 1240 }) }), state });
    expect(await screen.findByTestId('activity-mac-progress')).toHaveTextContent('Reading saved chats: 1,240 of 7,981');
    expect(await screen.findByTestId('activity-headline')).toBeInTheDocument();
  });
  it('says so, with a link to the switch, when Chats started elsewhere is off', async () => {
    const { user, store } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => status({ state: 'labs-off', done: null, total: null }) }), state });
    expect(await screen.findByTestId('activity-mac-labs-off')).toHaveTextContent(M.labOff);
    await user.click(screen.getByTestId('activity-mac-labs-open'));
    expect(store.getState().view).toBe('settings');
  });
  it('marks saved chats "outside", reads Not reported where the agent records no tokens, and opens one in the reader', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { client: host({ 'usage.macStatus': () => status(), 'usage.activity': (q) => (q.groupBy === 'chat' ? result({ rows: macRows(), rowCount: 2, mac: { outsideChats: 2, withoutTokens: { codex: 1 } } }) : result({ mac: { outsideChats: 2, withoutTokens: { codex: 1 } } })) }), state });
    const table = await screen.findByTestId('activity-breakdown-table');
    expect(within(table).getAllByTestId('activity-outside')).toHaveLength(2);
    const codex = within(table).getByRole('button', { name: M.openSaved(M.savedChat) });
    expect(codex).toBeDisabled();
    expect(within(codex.closest('[role=row]') as HTMLElement).getAllByText('Not reported').length).toBeGreaterThan(0);
    await user.click(within(table).getByRole('button', { name: M.openSaved('Rename the helpers') }));
    expect(usePastChat.getState().open).toMatchObject({ id: '42' });
  });
});
