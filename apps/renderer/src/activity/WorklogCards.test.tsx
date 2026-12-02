import { getPreloadMock as pm } from '../test/preloadMock';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TIME_LEDGER, USAGE_ACTIVITY } from '#config';
import { rangeOf, summarizeSpans, type TimeSpanRow } from '@idx/protocol/time-ledger';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { ActivityPage } from './ActivityPage';
import userEvent from '@testing-library/user-event';

const M = 60_000;
const C = TIME_LEDGER.copy;
const day = rangeOf('day', Date.now());
let n = 0;
const span = (kind: TimeSpanRow['kind'], s: number, e: number, over: Partial<TimeSpanRow> = {}): TimeSpanRow => ({
  id: `w${++n}`, kind, start: day.from + s, end: day.from + e, projectId: 'p1', sessionId: 's1', cli: 'claude', ticketKey: 'IDX-732', windowId: null, basis: 'exact', cause: null, endCause: null, closedByRestart: false, ...over,
});
const rows = [
  span('focus', 9 * 60 * M, 9 * 60 * M + 42 * M),
  span('review', 9 * 60 * M + 30 * M, 9 * 60 * M + 42 * M),
  span('agent', 9 * 60 * M, 10 * 60 * M + 10 * M),
  span('agent', 9 * 60 * M + 30 * M, 9 * 60 * M + 50 * M, { sessionId: 's2' }),
  span('agent', 11 * 60 * M, 11 * 60 * M + 20 * M, { sessionId: 's3', ticketKey: 'IDX-9' }),
  span('focus', 12 * 60 * M, 12 * 60 * M + 20_000, { sessionId: 's4', ticketKey: 'IDX-3' }), // 20 s: too little for a card
];
const summary = (from: number, to: number) => summarizeSpans(rows.filter((r) => r.start < to && (r.end ?? Infinity) > from), { from, to, now: Math.min(to, day.from + 14 * 60 * M), since: day.from, enabled: true });
const host = (tracker?: string) => {
  let base = tracker;
  const h = createFakeHost({
    'time.summary': (p) => summary(p.from, p.to),
    'time.status': () => ({ enabled: true, rows: rows.length, since: '2026-10-31', idleLimitMs: TIME_LEDGER.idleLimitMs, open: 0 }),
    'settings.get': () => ({ sandboxCleanupDays: 0, ...(base ? { trackerBaseUrl: base } : {}) }),
    'settings.set': (p) => { base = p.trackerBaseUrl ?? base; return { sandboxCleanupDays: 0, ...(base ? { trackerBaseUrl: base } : {}) }; },
  });
  return h;
};
const ui = <><ActivityPage /><ToastViewport /></>;
const timeState = { state: { view: 'activity' as const } };
const openDetails = async (): Promise<void> => { const d = await screen.findAllByRole('button', { name: 'Details' }); await userEvent.click(d[0]!); };
const openFold = async (): Promise<void> => { await openDetails(); await userEvent.click(await screen.findByRole('button', { name: USAGE_ACTIVITY.page.copy.time.worklog })); };
const card = async (key: string) => waitFor(() => { const el = document.querySelector(`[data-worklog-card="${key}"]`); if (!el) throw new Error(`no card ${key}`); return el as HTMLElement; });

import { beforeEach as beforeEachTab } from 'vitest';
beforeEachTab(() => window.localStorage.setItem('idx.activity.tab', 'time'));

describe('Worklog suggestions (ticket 732 P3)', () => {
  it('one card per ticket and day: your time and agent time apart, one-line comment; a few seconds gets no card; no ticket key = no card', async () => {
    renderWithIdx(ui, { ...timeState, client: host() });
    await openFold();
    const c = await card('IDX-732');
    expect(c.querySelector('[data-worklog-you]')!.textContent).toContain('42m');
    expect(c.querySelector('[data-worklog-you]')!.textContent).toContain('12m 0s reviewing');
    expect(c.querySelector('[data-worklog-agent]')!.textContent).toBe('1h 30m');
    expect(within(c).getByText('IDX-732: 42m of my time, agents worked 1h 30m across 2 chats.')).toBeInTheDocument();
    const only = await card('IDX-9');
    expect(only.querySelector('[data-worklog-you]')!.textContent).toBe('—');
    expect(only.textContent).toContain('IDX-9: agents worked 20m across 1 chat.');
    expect(document.querySelector('[data-worklog-card="IDX-3"]')).toBeNull();
    expect(document.querySelectorAll('[data-worklog-card]')).toHaveLength(2);
  });

  it('Copy puts day, duration and comment on the clipboard', async () => {
    const { user } = renderWithIdx(ui, { ...timeState, client: host() });
    await openFold();
    const c = await card('IDX-732');
    await user.click(within(c).getByRole('button', { name: C.copy }));
    expect(await navigator.clipboard.readText()).toBe(`${c.getAttribute('data-day')} · 42m\nIDX-732: 42m of my time, agents worked 1h 30m across 2 chats.`);
    expect(await screen.findByText(C.copied)).toBeInTheDocument();
  });

  it('Open ticket asks once where tickets live (an address must be http/https), saves it, then opens the ticket; later clicks open at once', async () => {
    const h = host();
    const { user } = renderWithIdx(ui, { ...timeState, client: h });
    await openFold();
    const c = await card('IDX-732');
    await user.click(within(c).getByRole('button', { name: C.openTicket }));
    const prompt = await waitFor(() => { const el = document.querySelector('[data-worklog-prompt]'); if (!el) throw new Error('no prompt'); return el as HTMLElement; });
    expect(vi.mocked(pm().openExternal)).not.toHaveBeenCalled();
    const input = within(prompt).getByLabelText(C.trackerLabel);
    await user.type(input, 'javascript:alert(1)');
    expect(within(prompt).getByText(C.trackerInvalid)).toBeInTheDocument();
    expect(within(prompt).getByRole('button', { name: C.trackerSave })).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'https://t.example/browse/');
    await user.click(within(prompt).getByRole('button', { name: C.trackerSave }));
    await waitFor(() => expect(vi.mocked(pm().openExternal)).toHaveBeenCalledWith('https://t.example/browse/IDX-732'));
    expect(h.calls.find((x) => x.method === 'settings.set')?.params).toEqual({ trackerBaseUrl: 'https://t.example/browse/' });
    expect(document.querySelector('[data-worklog-prompt]')).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-worklog-tracker]')!.textContent).toContain('https://t.example/browse/'));
    await user.click(within(await card('IDX-9')).getByRole('button', { name: C.openTicket }));
    expect(vi.mocked(pm().openExternal)).toHaveBeenLastCalledWith('https://t.example/browse/IDX-9');
    expect(document.querySelector('[data-worklog-prompt]')).toBeNull();
  });

  it('with an address saved, Open ticket opens straight away; Change reopens the field', async () => {
    const { user } = renderWithIdx(ui, { ...timeState, client: host('https://x.test/issues?id={key}') });
    await openFold();
    await waitFor(() => expect(document.querySelector('[data-worklog-tracker]')!.textContent).toContain('https://x.test/issues?id={key}'));
    await user.click(within(await card('IDX-732')).getByRole('button', { name: C.openTicket }));
    expect(vi.mocked(pm().openExternal)).toHaveBeenLastCalledWith('https://x.test/issues?id=IDX-732');
    await user.click(screen.getByRole('button', { name: `${C.worklogTitle}: ${USAGE_ACTIVITY.page.copy.time.ticketAddress}` }));
    await user.click(await screen.findByRole('menuitem', { name: /Ticket address/ }));
    expect(document.querySelector('[data-worklog-prompt]')).not.toBeNull();
  });

  it('no ticket keys: a plain line instead of cards', async () => {
    const h = createFakeHost({ 'time.summary': (p) => summarizeSpans([], { from: p.from, to: p.to, now: Date.now(), since: null, enabled: true }) });
    renderWithIdx(ui, { ...timeState, client: h });
    await openFold();
    expect(await screen.findByText(C.worklogNone)).toBeInTheDocument();
  });
});
