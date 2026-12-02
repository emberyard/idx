import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { TIME_LEDGER, USAGE_TIMELINE } from '#config';
import { productName } from '../lib/productName';
import type { LabsSnapshot } from '@idx/protocol/schemas';
import type { UsageTimeline } from '@idx/protocol/usage-timeline';
import type { TimeSummary } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { ActivityPage } from './ActivityPage';
import { noteFeature, setFeatureSink } from '../usage/featureEvents';

const C = USAGE_TIMELINE.copy;
const MIN = 60_000;
const NOW = Date.now();

const timeline = (over: Partial<UsageTimeline> = {}): UsageTimeline => ({
  on: true, from: NOW - 7 * 86_400_000, to: NOW, now: NOW, recording: true, since: NOW - 3 * 86_400_000,
  coverage: [
    { id: 'panel.files', group: 'panel', label: 'Files panel', state: 'used', uses: 5, lastTs: NOW },
    { id: 'panel.diff', group: 'panel', label: 'Diff panel', state: 'rarely', uses: 1, lastTs: NOW },
    { id: 'panel.browser', group: 'panel', label: 'Browser panel', state: 'never', uses: 0, lastTs: null },
  ],
  heat: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => (d === 1 && h === 10 ? 30 * MIN : 0))),
  hours: [], days: [{ day: '2026-10-30', you: 30 * MIN, agent: 10 * MIN }],
  projects: [{ projectId: null, you: 30 * MIN, agent: 10 * MIN }], clis: [{ cli: 'claude', you: 30 * MIN, agent: 10 * MIN }],
  surfaces: [{ group: 'panel', uses: 6 }],
  hurdles: [{ kind: 'error', count: 2, examples: [{ ts: NOW, ms: 2 * MIN, sessionId: null, projectId: null }] }, { kind: 'retry', count: 0, examples: [] }, { kind: 'stall', count: 0, examples: [] }, { kind: 'longWait', count: 0, examples: [] }],
  wins: { count: 4, examples: [{ ts: NOW, ms: 20_000, sessionId: null, projectId: null }] },
  ...over,
});
const labRow = (state: 'off' | 'on') => ({ id: USAGE_TIMELINE.labId, state }) as unknown as LabsSnapshot['features'][number];
const host = (t: UsageTimeline) => createFakeHost({ 'usage.timeline': () => t, 'time.summary': (p): TimeSummary => ({ from: p.from, to: p.to, now: NOW, since: null, enabled: true, idleLimitMs: TIME_LEDGER.idleLimitMs, totals: { focus: 0, agent: 0, agentWall: 0, agentOutput: 0, wait: 0, waitWall: 0, review: 0, notMeasured: 0, gaps: { asleep: 0, before: 0, closed: 0, idle: 0, locked: 0, off: 0 }, waits: 0, medianWaitMs: null, restartClosed: 0 }, projects: [], sessions: [], clis: [], tickets: [], ticketDays: [], days: [] }) });
const timeState = { state: { view: 'activity' as const } };

afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); setFeatureSink(null); });
const openDetails = async (): Promise<void> => { const d = await screen.findAllByRole('button', { name: 'Details' }); await userEvent.click(d[0]!); };
const openHow = async (): Promise<void> => { await openDetails(); await userEvent.click(await screen.findByRole('button', { name: USAGE_TIMELINE.copy.section(productName()) })); };
const setLab = (state: 'off' | 'on') => act(() => useLabsStore.setState({ snapshot: { features: [labRow(state)] }, load: 'ready' }));

import { beforeEach as beforeEachTab } from 'vitest';
beforeEachTab(() => window.localStorage.setItem('idx.activity.tab', 'time'));

describe('How I use <product> (ticket 540)', () => {
  it('is on the page even when a snapshot says the Labs switch is Off', async () => {
    setLab('off');
    renderWithIdx(<ActivityPage />, { ...timeState, client: host(timeline()) });
    await openHow();
    await waitFor(() => expect(document.querySelector('[data-how-i-use]')).not.toBeNull());
  });

  it('draws the heatmap, coverage counts, hurdles and wins when it is on', async () => {
    setLab('on');
    renderWithIdx(<ActivityPage />, { ...timeState, client: host(timeline()) });
    await openHow();
    await waitFor(() => expect(document.querySelector('[data-how-heatmap]')).not.toBeNull());
    expect(document.querySelector('[data-heat-cell="1-10"]')?.getAttribute('data-ms')).toBe(String(30 * MIN));
    expect(document.querySelector('[data-heat-cell="0-3"]')?.getAttribute('data-ms')).toBe('0');
    expect(document.querySelector('[data-coverage-count=used]')?.textContent).toContain('1');
    expect(document.querySelector('[data-coverage-count=never]')?.textContent).toContain('1');
    expect(document.querySelector('[data-hurdle=error]')?.textContent).toContain(C.hurdleCount(2));
    expect(document.querySelector('[data-hurdle=retry]')).toBeNull();
    expect(document.querySelector('[data-win-count="4"]')).not.toBeNull();
    expect(document.querySelector('[data-how-since]')?.textContent).toContain('Counting since');
  });

  it('keeps never-opened features folded until asked, and says so plainly', async () => {
    setLab('on');
    renderWithIdx(<ActivityPage />, { ...timeState, client: host(timeline()) });
    await openHow();
    await waitFor(() => expect(document.querySelector('[data-how-coverage]')).not.toBeNull());
    expect(document.querySelector('[data-coverage-row="panel.browser"]')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: C.showNever(1) }));
    expect(document.querySelector('[data-coverage-row="panel.browser"]')?.textContent).toContain(C.state.never);
  });

  it('nothing counted yet: says counting starts with the switch, no invented figures', async () => {
    setLab('on');
    renderWithIdx(<ActivityPage />, { ...timeState, client: host(timeline({ since: null, hurdles: [], wins: { count: 0, examples: [] }, projects: [], clis: [], surfaces: [], heat: Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0)) })) });
    await openHow();
    await waitFor(() => expect(document.querySelector('[data-how-since]')).not.toBeNull());
    expect(document.querySelector('[data-how-since]')?.textContent).toContain(C.notCountingYet);
    expect(screen.getByText(C.noneHurdles)).toBeInTheDocument();
    expect(screen.getByText(C.noneWins)).toBeInTheDocument();
  });
});

describe('noteFeature', () => {
  it('sends even when a snapshot says Off, and one use for a key and its menu command arriving together', () => {
    const seen: string[] = [];
    setFeatureSink((_k, id) => { seen.push(id); });
    setLab('off');
    noteFeature('panel.files', 'open', {}, 1000);
    noteFeature('panel.files', 'open', {}, 5000);
    noteFeature('panel.files', 'open', {}, 5200);
    noteFeature('panel.files', 'open', {}, 9000);
    expect(seen).toEqual(['panel.files', 'panel.files', 'panel.files']);
  });
});
