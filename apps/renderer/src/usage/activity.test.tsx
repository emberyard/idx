import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { USAGE_ACTIVITY } from '#config';
import type { ActivityQuery, ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ActivityPanel } from './ActivityPanel';
import { buildQuery, changePercent, defaultFilters, describeFilters, periodOf, sanitizeFilters, sortRows } from './activityModel';

const C = USAGE_ACTIVITY.copy;
const NOW = new Date(2026, 10, 5, 12).getTime();
const totals = (o: Partial<ActivityTotals> = {}): ActivityTotals => ({ turns: 4, chats: 2, inTotal: 1000, cacheRead: null, cacheWrite: null, out: 500, reasoning: null, costCliUsd: 1.5, unpricedTurns: 1, durationMs: 60_000, errorChats: 1, ...o });
const row = (key: string, label: string | null, o: Partial<ActivityRow> = {}): ActivityRow => ({ ...totals(), key, label, lastTs: NOW - 3_600_000, ...o });
const result = (o: Partial<ActivityResult> = {}): ActivityResult => ({
  rows: [row('claude', 'claude'), row('grok', 'grok', { out: null, costCliUsd: null, unpricedTurns: 3, durationMs: null }), row('newcli', 'newcli', { out: null, inTotal: null, costCliUsd: null, durationMs: null })],
  rowCount: 3, totals: totals({ turns: 12, chats: 3 }), previous: totals({ out: 250 }), days: [],
  options: { cli: ['claude', 'grok', 'newcli'], project: [{ id: 'p1', name: 'idx' }], model: ['m1'] },
  coverage: { rows: 12, since: '2026-10-11', imported: 0 }, ...o,
});
const host = (res: ActivityResult | (() => ActivityResult) = result()) => {
  const queries: ActivityQuery[] = [];
  const client = createFakeHost({
    'usage.status': () => ({ enabled: true, rows: 12, since: null }),
    'usage.activity': (q) => { queries.push(q); return typeof res === 'function' ? res() : res; },
    'usage.activityExport': () => ({ path: '/Users/x/Downloads/IDX-activity.csv', rows: 3 }),
  });
  return { client, queries };
};
beforeEach(() => { window.localStorage.clear(); });

describe('Activity panel (IDX-972)', () => {
  it('says what it covers, shows reported figures and never turns a missing one into 0', async () => {
    const { client } = host();
    renderWithIdx(<ActivityPanel />, { client });
    expect(await screen.findByTestId('activity-scope')).toHaveTextContent(C.scope);
    const out = await waitFor(() => document.querySelector('[data-activity-tile=out]') as HTMLElement);
    expect(out).toHaveTextContent('500');
    const grok = await waitFor(() => document.querySelector('[data-activity-row=grok]') as HTMLElement);
    expect(within(grok).getAllByText(C.notReported).length).toBeGreaterThanOrEqual(3);
    expect(grok).not.toHaveTextContent('$0');
    // a CLI the page has never heard of is listed with its own id, as a chip and as a row
    expect(document.querySelector('[data-activity-cli=newcli]')).toHaveTextContent('Newcli');
    expect(document.querySelector('[data-activity-row=newcli]')).toBeTruthy();
  });
  it('a cost note says how many turns reported none', async () => {
    renderWithIdx(<ActivityPanel />, { client: host().client });
    await screen.findByTestId('activity-scope');
    const cost = await waitFor(() => { const e = document.querySelector('[data-activity-tile=cost]') as HTMLElement | null; expect(e).not.toBeNull(); return e!; });
    expect(cost).toHaveTextContent(C.costNote(1));
  });
  it('filters change the query: CLI chip, errors only, long turns, spend', async () => {
    const { client, queries } = host();
    const { user } = renderWithIdx(<ActivityPanel />, { client });
    await screen.findByTestId('activity-scope');
    await user.click(await waitFor(() => document.querySelector('[data-activity-cli=grok]') as HTMLElement));
    await waitFor(() => expect(queries.at(-1)?.cli).toEqual(['grok']));
    await user.click(screen.getByRole('checkbox', { name: C.errorsOnly }));
    await waitFor(() => expect(queries.at(-1)?.status).toEqual(['error']));
    await user.click(screen.getByRole('checkbox', { name: C.longTurns }));
    await waitFor(() => expect(queries.at(-1)?.minDurationMs).toBe(USAGE_ACTIVITY.longTurnMs));
    await user.click(screen.getByRole('checkbox', { name: C.bypassOnly }));
    await waitFor(() => expect(queries.at(-1)?.bypassOnly).toBe(true));
    await user.type(screen.getByRole('textbox', { name: C.spendLabel }), '5');
    await waitFor(() => expect(queries.at(-1)?.minCostUsd).toBe(5));
    await user.click(screen.getByRole('button', { name: C.clear }));
    await waitFor(() => { const q = queries.at(-1)!; expect([q.cli, q.status, q.minDurationMs, q.minCostUsd, q.bypassOnly]).toEqual([undefined, undefined, undefined, undefined, undefined]); });
  });
  it('views change the grouping and are remembered', async () => {
    const { client, queries } = host();
    const { user, unmount } = renderWithIdx(<ActivityPanel />, { client });
    await screen.findByTestId('activity-scope');
    expect(queries.at(-1)?.groupBy).toBe('day');
    await user.click(screen.getByRole('radio', { name: 'By project' }));
    await waitFor(() => expect(queries.at(-1)?.groupBy).toBe('project'));
    unmount();
    const again = host();
    renderWithIdx(<ActivityPanel />, { client: again.client });
    await waitFor(() => expect(again.queries.at(-1)?.groupBy).toBe('project'));
  });
  it('a row opens the chats behind it with the filter used shown', async () => {
    const { client, queries } = host();
    const { user } = renderWithIdx(<ActivityPanel />, { client });
    await screen.findByTestId('activity-scope');
    await user.click(screen.getByRole('radio', { name: 'By CLI' }));
    const btn = await waitFor(() => document.querySelector('[data-activity-row=grok] button') as HTMLElement);
    await user.click(btn);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ groupBy: 'chat', cli: ['grok'] }));
    expect(await screen.findByTestId('activity-filter-used')).toHaveTextContent('Grok');
  });
  it('By chat lists chats with an Open button; a deleted chat cannot be opened', async () => {
    const chats = result({ rows: [row('s1', 'Fix it', { projectId: 'p1', projectName: 'idx', cli: 'claude', status: 'error' }), row('s2', null, { projectId: null, projectName: null, cli: 'claude', status: null })] });
    const { client } = host(chats);
    const { user } = renderWithIdx(<ActivityPanel />, { client });
    await user.click(await screen.findByRole('radio', { name: 'By chat' }));
    const s1 = await waitFor(() => document.querySelector('[data-activity-chat=s1]') as HTMLElement);
    expect(within(s1).getByText('idx · Claude')).toBeInTheDocument();
    expect(within(s1).getByRole('button', { name: 'Open chat Fix it' })).toBeEnabled();
    const s2 = document.querySelector('[data-activity-chat=s2]') as HTMLElement;
    expect(within(s2).getByText(C.unknown.chat)).toBeInTheDocument();
    expect(within(s2).getByRole('button', { name: `Open chat ${C.unknown.chat}` })).toBeDisabled();
  });
  it('export sends the same query, the format and the filter in words', async () => {
    const { client } = host();
    const { user } = renderWithIdx(<ActivityPanel />, { client });
    await screen.findByTestId('activity-scope');
    await user.click(await screen.findByRole('button', { name: new RegExp(C.exportCsv) }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'usage.activityExport')).toBe(true));
    const call = client.calls.find((c) => c.method === 'usage.activityExport')!.params as { format: string; filterText: string; query: ActivityQuery };
    expect(call.format).toBe('csv');
    expect(call.filterText).toMatch(/^\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}/);
    expect(call.query.groupBy).toBe('day');
  });
  it('empty ledger, empty filter result, failure and recording off are each said plainly', async () => {
    const empty = host(result({ rows: [], rowCount: 0, totals: totals({ turns: 0, chats: 0, out: null, inTotal: null, costCliUsd: null, unpricedTurns: 0, durationMs: null, errorChats: 0 }), previous: null, coverage: { rows: 0, since: null, imported: 0 } }));
    const a = renderWithIdx(<ActivityPanel />, { client: empty.client });
    expect(await screen.findByTestId('activity-empty')).toHaveTextContent(C.emptyTitle);
    a.unmount();
    const none = host(result({ rows: [], rowCount: 0, totals: totals({ turns: 0, chats: 0 }), previous: null }));
    const b = renderWithIdx(<ActivityPanel />, { client: none.client });
    expect(await screen.findByTestId('activity-none')).toHaveTextContent(C.emptyFiltered);
    b.unmount();
    const bad = createFakeHost({ 'usage.status': () => ({ enabled: false, rows: 3, since: null }), 'usage.activity': () => { throw new Error('ledger down'); } });
    renderWithIdx(<ActivityPanel />, { client: bad });
    expect(await screen.findByTestId('activity-error')).toHaveTextContent('ledger down');
    expect(await screen.findByTestId('activity-ledger-off')).toBeInTheDocument();
  });
  it('imported rows change the scope line', async () => {
    renderWithIdx(<ActivityPanel />, { client: host(result({ coverage: { rows: 12, since: null, imported: 2 } })).client });
    expect(await screen.findByText(C.scopeWithImports)).toBeInTheDocument();
  });
});

describe('activity model (IDX-972)', () => {
  it('periods: today starts at local midnight, ranges count back, a bad custom range falls back', () => {
    const f = defaultFilters(NOW);
    expect(periodOf({ ...f, view: 'today' }, NOW)).toEqual({ sinceMs: new Date(2026, 10, 5).getTime(), untilMs: null });
    expect(periodOf({ ...f, view: 'project', range: 'month' }, NOW).sinceMs).toBe(NOW - 30 * 86_400_000);
    expect(periodOf({ ...f, view: 'project', range: 'custom', from: '2026-11-01', to: '2026-11-02' }, NOW)).toEqual({ sinceMs: new Date(2026, 10, 1).getTime(), untilMs: new Date(2026, 10, 3).getTime() });
    expect(periodOf({ ...f, view: 'project', range: 'custom', from: '2026-11-04', to: '2026-11-02' }, NOW).sinceMs).toBe(NOW - 7 * 86_400_000);
  });
  it('buildQuery maps each filter and leaves unset ones out', () => {
    const f = { ...defaultFilters(NOW), view: 'chat' as const, cli: ['agy'], project: '__none', errorsOnly: true, longTurns: true, billing: 'metered' as const, minCost: '$2.5' };
    const q = buildQuery(f, NOW);
    expect(q).toMatchObject({ groupBy: 'chat', cli: ['agy'], projectId: [''], status: ['error'], minDurationMs: USAGE_ACTIVITY.longTurnMs, billing: 'metered', minCostUsd: 2.5 });
    expect(Object.keys(buildQuery(defaultFilters(NOW), NOW)).sort()).toEqual(['groupBy', 'sinceMs']);
  });
  it('change vs before is null when there is nothing to compare, never 0', () => {
    expect(changePercent(10, null)).toBeNull();
    expect(changePercent(null, 5)).toBeNull();
    expect(changePercent(10, 0)).toBeNull();
    expect(changePercent(150, 100)).toBe(50);
  });
  it('sorting puts a row with no figure last in both directions', () => {
    const rows = [row('a', 'a', { out: null }), row('b', 'b', { out: 5 }), row('c', 'c', { out: 9 })];
    expect(sortRows(rows, { key: 'out', dir: 'desc' }, 'cli').map((r) => r.key)).toEqual(['c', 'b', 'a']);
    expect(sortRows(rows, { key: 'out', dir: 'asc' }, 'cli').map((r) => r.key)).toEqual(['b', 'c', 'a']);
    expect(sortRows(rows, null, 'cli').map((r) => r.key)).toEqual(['a', 'b', 'c']);
  });
  it('stored filters are checked field by field', () => {
    const f = sanitizeFilters({ view: 'nonsense', range: 'month', cli: ['x', 5], errorsOnly: 'yes', from: 'bad', minCost: 7 }, NOW);
    expect(f.view).toBe(USAGE_ACTIVITY.defaultView);
    expect(f.range).toBe('month');
    expect(f.cli).toEqual(['x']);
    expect(f.errorsOnly).toBe(false);
    expect(f.minCost).toBe('');
    expect(sanitizeFilters(null, NOW)).toEqual(defaultFilters(NOW));
  });
  it('describes the filter in words', () => {
    const f = { ...defaultFilters(NOW), cli: ['claude'], project: 'p1', bypassOnly: true };
    const text = describeFilters(f, NOW, () => 'idx');
    expect(text).toContain('CLI: Claude');
    expect(text).toContain('Project: idx');
    expect(text).toContain(C.bypassOnly);
  });
});
