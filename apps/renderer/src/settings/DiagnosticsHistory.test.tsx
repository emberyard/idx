import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TIME_LEDGER } from '#config';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { HistoryCards } from './DiagnosticsHistory';

const C = TIME_LEDGER.copy;
const M = 60_000;
const NOW = new Date(2026, 9, 31, 15).getTime();
const stat = (n: number, median: number | null, p90: number | null) => ({ n, median, p90 });
const insights = {
  now: NOW, from: NOW - 14 * 24 * 60 * M, to: NOW + M, enabled: true, since: NOW - 3 * 24 * 60 * M,
  turns: [
    { id: 't1', sessionId: 's1', projectId: 'p1', cli: 'claude', ticketKey: 'IDX-732', start: NOW - 90 * M, end: null, endCause: null, basis: 'exact', stuck: true, closedByRestart: false },
    { id: 't2', sessionId: 's1', projectId: 'p1', cli: 'gemini', ticketKey: null, start: NOW - 200 * M, end: NOW - 190 * M, endCause: 'done', basis: 'output', stuck: false, closedByRestart: false },
  ],
  waits: {
    total: stat(5, 3 * M, 20 * M), byWhere: { mac: stat(3, 2 * M, 4 * M), phone: stat(2, 12 * M, 20 * M), dismissed: stat(0, null, null), auto: stat(0, null, null) },
    byCause: { permission: stat(4, 3 * M, 12 * M), question: stat(1, 20 * M, 20 * M), error: stat(0, null, null) },
    byDay: [{ day: '2026-10-31', n: 5, median: 3 * M, p90: 20 * M }], open: 1, oldestOpenSince: NOW - 25 * M,
  },
  jobs: [
    { id: 'j1', sessionId: 's1', projectId: 'p1', kind: 'detached', taskType: 'detached_shell', start: NOW - 300 * M, end: NOW - 100 * M, outcome: 'ended', stuck: null, closedByRestart: false },
    { id: 'j2', sessionId: 's1', projectId: 'p1', kind: 'sdk', taskType: 'local_bash', start: NOW - 500 * M, end: NOW - 400 * M, outcome: 'interrupted', stuck: 'self-match', closedByRestart: true },
  ],
  releases: [
    { id: 3, ts: NOW - 60 * M, kind: 'installed', version: '0.1.57', fromVersion: '0.1.56', detail: null, tookMs: M },
    { id: 2, ts: NOW - 120 * M, kind: 'ready', version: '0.1.57', fromVersion: null, detail: null, tookMs: 4 * M },
    { id: 1, ts: NOW - 130 * M, kind: 'failed', version: '0.1.57', fromVersion: null, detail: "Couldn't reach the update server", tookMs: null },
  ],
  coverage: [{ day: '2026-10-30', start: NOW - 24 * 60 * M, elapsed: 20 * 60 * M, measured: 15 * 60 * M }, { day: '2026-10-31', start: NOW - 15 * 60 * M, elapsed: 10 * 60 * M, measured: 4 * 60 * M }],
};

describe('Diagnostics history cards (ticket 732 P5)', () => {
  it('turn timeline marks a possibly stuck turn; background jobs keep their outcome; needs-you times split Mac and phone; releases show download and restart times; coverage shows the measured share', async () => {
    renderWithIdx(<HistoryCards />, { client: createFakeHost({ 'time.insights': () => insights as never }) });
    const turns = await waitFor(() => { const el = document.querySelector('[data-diag=turns]'); if (!el) throw new Error('no turns'); return el as HTMLElement; });
    const stuck = turns.querySelector('[data-turn=t1]')!;
    expect(stuck.getAttribute('data-stuck')).toBe('1');
    expect(within(stuck as HTMLElement).getByText(C.stuck)).toBeInTheDocument();
    expect(stuck.textContent).toContain('1h 30m'); // still running, so it counts to now
    expect(stuck.textContent).toContain(C.turnsRunning);
    expect(turns.querySelector('[data-turn=t2]')!.getAttribute('data-stuck')).toBeNull();
    expect(turns.querySelector('[data-turn=t2]')!.textContent).toContain('Finished');

    const jobs = document.querySelector('[data-diag=jobs]') as HTMLElement;
    expect(jobs.querySelector('[data-job=j1]')!.textContent).toContain('Ended');
    expect(jobs.querySelector('[data-job=j2]')!.textContent).toContain('IDX closed');
    expect(within(jobs.querySelector('[data-job=j2]') as HTMLElement).getByText(C.jobSelfMatch)).toBeInTheDocument();

    expect(screen.getByText(C.waitsOldest('25m 0s'))).toBeInTheDocument();
    const rowOf = (id: string) => document.querySelector(`[data-wait-row="${id}"]`) as HTMLElement;
    expect(rowOf('mac').textContent).toContain(C.waitWhere.mac);
    expect(rowOf('mac').textContent).toContain('2m 0s');
    expect(rowOf('phone').textContent).toContain('12m 0s');
    expect(rowOf('phone').textContent).toContain('20m 0s');
    expect(rowOf('error').textContent).toContain('—');
    expect(rowOf('2026-10-31').textContent).toContain('5');

    const rel = document.querySelector('[data-diag=releases]') as HTMLElement;
    expect(rel.querySelector('[data-release=installed]')!.textContent).toContain(`${C.releaseFrom('0.1.56')} · ${C.releaseRestart('1m 0s')}`);
    expect(rel.querySelector('[data-release=ready]')!.textContent).toContain(C.releaseDownload('4m 0s'));
    expect(rel.querySelector('[data-release=failed]')!.textContent).toContain("Couldn't reach the update server");

    const cov = document.querySelector('[data-diag=coverage]') as HTMLElement;
    expect(cov.querySelector('[data-coverage-day="2026-10-30"]')!.textContent).toContain('75%');
    expect(cov.querySelector('[data-coverage-day="2026-10-31"]')!.textContent).toContain('40%');
    expect(cov.querySelector('[data-coverage-day="2026-10-31"]')!.textContent).toContain(C.coverageDay('4h 0m', '10h 0m'));
  });

  it('nothing recorded yet: each card says so plainly', async () => {
    renderWithIdx(<HistoryCards />, { client: createFakeHost({}) });
    await waitFor(() => expect(document.querySelector('[data-diag-empty=turns]')).not.toBeNull());
    for (const k of ['jobs', 'waits', 'releases', 'coverage']) expect(document.querySelector(`[data-diag-empty=${k}]`)).not.toBeNull();
    expect(screen.getByText(C.waitsNoOpen)).toBeInTheDocument();
  });

  it('a long list shows the first rows and "Show all N"', async () => {
    const turns = Array.from({ length: 12 }, (_, i) => ({ ...insights.turns[1]!, id: `t${i}`, start: NOW - (i + 1) * 20 * M, end: NOW - (i + 1) * 20 * M + M }));
    const { user } = renderWithIdx(<HistoryCards />, { client: createFakeHost({ 'time.insights': () => ({ ...insights, turns }) as never }) });
    const table = await waitFor(() => { const el = document.querySelector('[data-diag=turns]'); if (!el) throw new Error('no turns'); return el as HTMLElement; });
    expect(table.querySelectorAll('[data-turn]')).toHaveLength(TIME_LEDGER.insights.shownRows);
    await user.click(screen.getByRole('button', { name: 'Show all 12 turns' }));
    expect(table.querySelectorAll('[data-turn]')).toHaveLength(12);
  });
});
