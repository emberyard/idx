import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TIME_LEDGER, USAGE_ACTIVITY } from '#config';
import { rangeOf, summarizeSpans, type TimeSpanRow } from '@idx/protocol/time-ledger';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ActivityPage } from './ActivityPage';
import { useIdx } from '../store/context';
import { SettingsView } from '../settings/SettingsView';
/** Settings until a link opens Activity (the App's own switch). */
const Page = () => (useIdx((s) => s.view) === 'activity' ? <ActivityPage /> : <SettingsView />);
import { ToastViewport } from '../ui';
import { timeLine } from '../chat/MeasuredChip';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const M = 60_000;
const day = rangeOf('day', Date.now());
let n = 0;
const span = (kind: TimeSpanRow['kind'], s: number, e: number, over: Partial<TimeSpanRow> = {}): TimeSpanRow => ({
  id: `t${++n}`, kind, start: day.from + s, end: day.from + e, projectId: 'p1', sessionId: 's1', cli: 'claude', ticketKey: 'IDX-732', windowId: null, basis: 'exact', cause: null, endCause: null, closedByRestart: false, ...over,
});
const rows = [
  span('gap', 0, 8 * 60 * M, { kind: 'gap', cause: 'asleep', sessionId: null }),
  span('focus', 9 * 60 * M, 9 * 60 * M + 42 * M),
  span('agent', 9 * 60 * M, 10 * 60 * M + 10 * M),
  span('agent', 9 * 60 * M + 30 * M, 9 * 60 * M + 50 * M, { sessionId: 's2', cli: 'gemini', basis: 'output' }),
  span('wait', 10 * 60 * M + 10 * M, 10 * 60 * M + 28 * M, { cause: 'permission' }),
  span('review', 9 * 60 * M + 30 * M, 9 * 60 * M + 42 * M),
  span('gap', 11 * 60 * M, 11 * 60 * M + 20 * M, { cause: 'idle', sessionId: null }),
];
const summary = (from: number, to: number) => summarizeSpans(rows.filter((r) => r.start < to && (r.end ?? Infinity) > from), { from, to, now: Math.min(to, day.from + 12 * 60 * M), since: day.from, enabled: true });
const host = () => createFakeHost({ 'time.summary': (p) => summary(p.from, p.to), 'time.status': () => ({ enabled: true, rows: rows.length, since: '2026-10-31', idleLimitMs: TIME_LEDGER.idleLimitMs, open: 0 }) });
const timeState = { state: { view: 'activity' as const } };

describe('Where did my time go (ticket 732)', () => {
  it('tiles for you / agents / waited / review, and not measured by cause, never as zero', async () => {
    const view = renderWithIdx(<ActivityPage />, { ...timeState, client: host() });
    expect(await screen.findByRole('heading', { name: USAGE_ACTIVITY.page.copy.time.title })).toBeInTheDocument();
    await view.user.click(screen.getByRole('radio', { name: 'Today' }));
    const tile = async (id: string) => waitFor(() => { const el = document.querySelector(`[data-time-tile=${id}]`); if (!el) throw new Error('no tile'); return el as HTMLElement; });
    expect((await tile('focus')).textContent).toContain('42m');
    expect((await tile('agent')).textContent).toContain('1h 30m');
    expect((await tile('agent')).textContent).toContain('1h 10m with at least one agent working');
    expect((await tile('wait')).textContent).toContain('18m');
    expect((await tile('wait')).textContent).toContain('1 wait · median 18m');
    expect((await tile('review')).textContent).toContain('12m');
    const unmeasured = await tile('notMeasured');
    expect(unmeasured.textContent).toContain('Mac asleep 8h 0m');
    expect(unmeasured.textContent).toContain('No input 20m');
    // hatched bands carry their reason
    expect([...document.querySelectorAll('[data-time-gap]')].map((g) => g.getAttribute('data-time-gap'))).toEqual(['asleep', 'idle']);
    expect(screen.getByText(/20m 0s of agent time is judged from terminal output/)).toBeInTheDocument();
    // groups: by CLI and by ticket
    const { user } = view;
    await user.click(screen.getByRole('button', { name: /By CLI/ }));
    await user.click(screen.getByRole('button', { name: /By ticket/ }));
    const clis = document.querySelector('[data-time-group=clis]') as HTMLElement;
    expect(within(clis).getByText('gemini')).toBeInTheDocument();
    expect(within(document.querySelector('[data-time-group=tickets]') as HTMLElement).getByText('IDX-732')).toBeInTheDocument();
  });

  it('the default range draws seven day rows; Today draws one; the earlier period moves the request back and Later comes back to now', async () => {
    const h = host();
    const { user } = renderWithIdx(<ActivityPage />, { ...timeState, client: h });
    await waitFor(() => expect(document.querySelectorAll('[data-time-day]')).toHaveLength(7));
    expect(screen.getByRole('button', { name: USAGE_ACTIVITY.page.copy.stepForward })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: USAGE_ACTIVITY.page.copy.stepBack }));
    await waitFor(() => expect(screen.getByRole('button', { name: USAGE_ACTIVITY.page.copy.stepForward })).toBeEnabled());
    const calls = h.calls.filter((c) => c.method === 'time.summary').map((c) => c.params as { from: number; to: number });
    expect(calls.at(-1)!.to).toBeLessThan(calls[0]!.to);
    expect(calls.at(-1)!.to - calls.at(-1)!.from).toBeGreaterThanOrEqual(7 * 24 * 60 * M - 3_600_000);
    await user.click(screen.getByRole('radio', { name: 'Today' }));
    await waitFor(() => expect(document.querySelectorAll('[data-time-day]')).toHaveLength(1));
  });

  it('30 days draws one bar per day instead of 30 lane blocks', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { ...timeState, client: host() });
    await user.click(screen.getByRole('radio', { name: '30 days' }));
    await waitFor(() => expect(screen.getByTestId('activity-time-perday')).toBeInTheDocument());
    expect(document.querySelectorAll('[data-testid=activity-time-perday] [data-time-day]')).toHaveLength(30);
  });

  it('nothing recorded: the range is "before recording began", not zero time', async () => {
    const h = createFakeHost({ 'time.summary': (p) => summarizeSpans([], { from: p.from, to: p.to, now: Date.now(), since: null, enabled: true }) });
    renderWithIdx(<ActivityPage />, { ...timeState, client: h });
    expect(await screen.findByText(TIME_LEDGER.copy.neverRecorded)).toBeInTheDocument();
    expect(screen.getByText(USAGE_ACTIVITY.page.copy.time.empty)).toBeInTheDocument();
    expect(document.querySelector('[data-time-tile=notMeasured]')!.textContent).toContain('Before recording began');
  });

  it('the Diagnostics card: size, Export JSON / CSV, Reset asks once, and opens the view', async () => {
    let rowsLeft = 7;
    const h = host();
    h.handlers['time.status'] = () => ({ enabled: true, rows: rowsLeft, since: '2026-10-31', idleLimitMs: TIME_LEDGER.idleLimitMs, open: 1 });
    h.handlers['time.export'] = (p) => ({ path: `/Users/x/Downloads/IDX-time-1.${p.format}`, rows: 7 });
    h.handlers['time.reset'] = () => { rowsLeft = 0; return { deleted: 7 }; };
    const { user } = renderWithIdx(<><Page /><ToastViewport /></>, { state: { view: 'settings' as const, settingsSection: 'diagnostics' as const }, client: h });
    expect(await screen.findByText('7 spans saved · since 2026-10-31')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: TIME_LEDGER.copy.exportCsv }));
    expect(await screen.findByText('Saved to /Users/x/Downloads/IDX-time-1.csv')).toBeInTheDocument();
    await user.click(within(screen.getByTestId('time-ledger-card')).getByRole('button', { name: TIME_LEDGER.copy.resetAria }));
    expect(screen.getByText(TIME_LEDGER.copy.resetConfirm)).toBeInTheDocument();
    await user.click(within(screen.getByTestId('time-ledger-card')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(TIME_LEDGER.copy.none)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: TIME_LEDGER.copy.open }));
    expect(await screen.findByRole('heading', { name: USAGE_ACTIVITY.page.copy.time.title })).toBeInTheDocument();
  });

  it('the chat header line', () => {
    expect(timeLine(null)).toBeNull();
    expect(timeLine({ focus: 0, review: 0, agent: 0, wait: 0, waits: 0, since: null })).toBe(TIME_LEDGER.copy.headerNone);
    expect(timeLine({ focus: 42 * M, review: 0, agent: 70 * M, wait: 18 * M, waits: 2, since: 1 })).toBe('Time ledger: you 42m 0s · agent 1h 10m · waited on you 18m 0s');
  });
});
