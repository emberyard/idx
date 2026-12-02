import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TIME_LEDGER, USAGE_ACTIVITY } from '#config';
import { rangeOf, summarizeSpans, type TimeSpanRow } from '@idx/protocol/time-ledger';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ActivityPage } from './ActivityPage';
import { agentWorkingMs } from './timeModel';
import { formatDuration } from '../lib/format';
import { timeLine } from '../chat/MeasuredChip';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';
import { tipOf } from '../test/tooltip';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => { setSimplerForTest(false); window.localStorage.setItem('idx.activity.tab', 'time'); });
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
    expect(await screen.findByTestId('activity-time')).toBeInTheDocument();
    await view.user.click(screen.getByRole('radio', { name: 'Today' }));
    const tile = async (id: string) => waitFor(() => { const el = document.querySelector(`[data-time-tile=${id}]`); if (!el) throw new Error('no tile'); return el as HTMLElement; });
    // IDX-1183 r2 (R2-55): the tiles wrap from 9rem, and a pane narrower than that uses the full width
    expect((await tile('focus')).parentElement!.style.gridTemplateColumns).toContain('minmax(min(100%, 9rem)');
    expect((await tile('focus')).textContent).toContain('42m');
    // one figure: wall-clock time with an agent working (1h 10m), the same value agentWorkingMs gives; the per-chat sum (1h 30m) is named once, never as "Agents working"
    const wall = summary(day.from, day.from + 24 * 60 * M).totals;
    expect((await tile('agent')).textContent).toContain(formatDuration(agentWorkingMs(wall)));
    expect((await tile('agent')).textContent).toContain('1h 10m');
    expect((await tile('agent')).textContent).not.toContain('1h 30m');
    expect(document.body.textContent).toContain('Agent hours (all chats added up): 1h 30m');
    expect(document.querySelectorAll('[data-time-tile=agent]').length).toBe(1);
    expect((await tile('wait')).textContent).toContain('18m');
    expect((await tile('wait')).getAttribute('aria-description')).toContain('1 wait · median 18m');
    expect(tipOf(await tile('wait'))).toContain('1 wait · median 18m');
    expect(document.querySelector('[data-time-tile=notMeasured]')).toBeNull();
    const unmeasured = document.querySelector('[data-time-legend=gaps]') as HTMLElement;
    // ticket 1191: the reason is the kit tooltip on hover, not a browser title.
    expect(unmeasured.hasAttribute('title')).toBe(false);
    fireEvent.pointerEnter(unmeasured);
    const gapTip = await screen.findByRole('tooltip', {}, { timeout: 2000 });
    expect(gapTip.textContent).toContain('Mac asleep 8h 0m');
    expect(gapTip.textContent).toContain(`${TIME_LEDGER.copy.gapCause.idle} 20m`);
    fireEvent.pointerLeave(unmeasured);
    // hatched bands carry their reason
    expect([...document.querySelectorAll('[data-time-gap]')].map((g) => g.getAttribute('data-time-gap'))).toEqual(['asleep', 'idle']);
    expect(screen.getByText(/20m 0s of agent time is judged from terminal output/)).toBeInTheDocument();
    // groups: by CLI and by ticket
    const { user } = view;
    await user.click((await screen.findAllByRole('button', { name: 'Details' }))[0]!);
    await user.click(screen.getByRole('button', { name: /By agent/ }));
    await user.click(screen.getByRole('button', { name: /By ticket/ }));
    const clis = document.querySelector('[data-time-group=clis]') as HTMLElement;
    expect(within(clis).getByText('gemini')).toBeInTheDocument();
    expect(within(document.querySelector('[data-time-group=tickets]') as HTMLElement).getByText('IDX-732')).toBeInTheDocument();
  });

  it('hours of today before recording began are a neutral hatch with their own legend, never the "away or closed" colour', async () => {
    const recorded = [span('focus', 9 * 60 * M, 9 * 60 * M + 30 * M)];
    const h = createFakeHost({ 'time.summary': (p) => summarizeSpans(recorded, { from: p.from, to: p.to, now: day.from + 12 * 60 * M, since: day.from + 7 * 60 * M, enabled: true }), 'time.status': () => ({ enabled: true, rows: 1, since: '2026-10-31', idleLimitMs: TIME_LEDGER.idleLimitMs, open: 0 }) });
    const view = renderWithIdx(<ActivityPage />, { ...timeState, client: h });
    await view.user.click(await screen.findByRole('radio', { name: 'Today' }));
    const before = await waitFor(() => { const el = document.querySelector('[data-time-gap=before]'); if (!el) throw new Error('no before band'); return el as HTMLElement; });
    expect(before.className).toContain('hatch-unmeasured');
    expect(before.className).not.toContain('bg-chart-4');
    expect(document.querySelector('[data-time-legend=before]')).not.toBeNull();
    expect(document.querySelector('[data-time-legend=gaps]')).toBeNull();
  });

  it('the default range draws the recorded day as a row and says once that the six days before recording began (no hatched rows); Today draws one; the earlier period moves the request back and Later comes back to now', async () => {
    const h = host();
    const { user } = renderWithIdx(<ActivityPage />, { ...timeState, client: h });
    await waitFor(() => expect(document.querySelectorAll('[data-time-day]')).toHaveLength(1));
    expect(screen.getByTestId('activity-time-before')).toHaveTextContent(TIME_LEDGER.copy.gapCause.before);
    // IDX-1183 r2: the period stepper lives in the page menu.
    const item = async (name: string) => { await user.click(screen.getByTestId('activity-menu')); return screen.findByRole('menuitem', { name }); };
    expect(await item(USAGE_ACTIVITY.page.copy.stepForward)).toHaveAttribute('aria-disabled', 'true');
    await user.click(await screen.findByRole('menuitem', { name: USAGE_ACTIVITY.page.copy.stepBack }));
    await waitFor(async () => expect(await item(USAGE_ACTIVITY.page.copy.stepForward)).not.toHaveAttribute('aria-disabled', 'true'));
    await user.keyboard('{Escape}');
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

  it('30 days: days before recording are hatched columns said once, and the axis names the days and months without cutting them', async () => {
    const { user } = renderWithIdx(<ActivityPage />, { ...timeState, client: host() });
    await user.click(screen.getByRole('radio', { name: '30 days' }));
    const chart = await screen.findByTestId('activity-time-perday');
    const hatched = chart.querySelectorAll('[data-time-before]');
    expect(hatched.length).toBeGreaterThanOrEqual(28);
    for (const el of hatched) expect(el.querySelector('.hatch-unmeasured')).not.toBeNull();
    // one statement, no second legend chip for the same thing
    expect(screen.getAllByTestId('activity-time-before')).toHaveLength(1);
    expect(document.querySelector('[data-time-legend=before]')).toBeNull();
    const labels = [...chart.querySelectorAll<HTMLElement>('[data-axis-day], [data-axis-month]')];
    expect(labels.length).toBeGreaterThan(10);
    for (const el of labels) { expect(el.className).not.toMatch(/\btruncate\b|overflow-hidden/); expect(el.textContent ?? '').not.toContain('…'); }
    expect(chart.querySelector('[data-axis-month]')?.className).toContain('whitespace-nowrap');
    // today is labelled (the last bar is never skipped by the stride)
    expect(chart.querySelectorAll('[data-time-day]')).toHaveLength(30);
  });

  it('the week rows carry "Wed 18"-style names without the year, and the tiles keep the legend order', async () => {
    renderWithIdx(<ActivityPage />, { ...timeState, client: host() });
    await waitFor(() => expect(document.querySelector('[data-time-tile]')).not.toBeNull());
    expect([...document.querySelectorAll('[data-time-tile]')].map((t) => t.getAttribute('data-time-tile'))).toEqual(['focus', 'agent', 'wait']);
    for (const el of document.querySelectorAll<HTMLElement>('[data-time-day] > span')) expect(el.textContent ?? '').not.toMatch(/20\d\d/);
  });

  it('nothing recorded: the range is "before recording began", not zero time', async () => {
    const h = createFakeHost({ 'time.summary': (p) => summarizeSpans([], { from: p.from, to: p.to, now: Date.now(), since: null, enabled: true }) });
    renderWithIdx(<ActivityPage />, { ...timeState, client: h });
    // ticket 1350: the kit empty state: a short title and the one sentence under it, each once.
    expect(await screen.findByTestId('activity-time-empty')).toHaveTextContent(TIME_LEDGER.copy.neverRecordedHint);
    expect(screen.getAllByText(USAGE_ACTIVITY.page.copy.time.nothingYet)).toHaveLength(1);
    expect(screen.getAllByText(TIME_LEDGER.copy.neverRecordedHint)).toHaveLength(1);
    expect(document.querySelector('[data-time-tile]')).toBeNull();
  });

  // IDX-1165 (wave 4): the Diagnostics time card is gone (Export moves to Activity, Delete to Data ▸ Recorded activity), so its test went with it.

  it('the chat header line', () => {
    expect(timeLine(null)).toBeNull();
    expect(timeLine({ focus: 0, review: 0, agent: 0, wait: 0, waits: 0, since: null })).toBe(TIME_LEDGER.copy.headerNone);
    expect(timeLine({ focus: 42 * M, review: 0, agent: 70 * M, wait: 18 * M, waits: 2, since: 1 })).toBe('Time ledger: you 42m 0s · agent 1h 10m · waited on you 18m 0s');
  });
});
