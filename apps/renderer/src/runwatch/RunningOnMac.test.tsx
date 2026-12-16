import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { EMPTY_RUN_LIST, buildRunList, runningOnMac, type RunFact, type RunList } from '@idx/protocol/run-watch';
import { RunningNow } from '../settings/RunningNow';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { RunningFooterLine, RunningOnMac, rowFacts } from './RunningOnMac';

const H = 3_600_000;
const NOW = Date.now();
const fact = (o: Partial<RunFact> = {}): RunFact => ({
  id: 'proc:s1:9001', kind: 'detached', name: 'python3 -m http.server 8000', sessionId: 's1', projectId: 'p1', project: 'Website',
  startedBy: { chatId: 's1', chatName: 'Fix the pricing page', leadId: null, leadName: null, leadRole: null },
  startedAt: NOW - 46 * H, lastActivityAt: null, activityObserved: false, tokens: null, parent: 'alive', alive: 'proven', pid: 9001, turn: false, canStop: true, canClear: false, ...o,
});
const listOf = (facts: RunFact[]): RunList => buildRunList(facts, { now: NOW, off: [], limits: {}, asleep: [] }, NOW);
const res = (id: string, pid: number, o: Partial<{ cpuPct: number | null; rssBytes: number | null; ports: number[] }> = {}) => ({ id, pid, cpuPct: 0.3, rssBytes: 21 * 1024 * 1024, ports: [8000], ...o });
const procs = { processes: [], terminals: { count: 0, rssBytes: 0 }, totalRssBytes: 0, idleStopMinutes: 45, maxLive: 8, budget: { automatic: false, pressure: 'normal' as const, totalBytes: 0, availableBytes: 0, perChatBytes: 0, maxBytes: 0 } };

describe('ticket 1792 Running on this Mac', () => {
  it('lists only the programs chats started, longest first, each with chat, port, age, processor, memory and a quiet long-run word', async () => {
    const list = listOf([
      fact({ id: 'proc:s1:9002', pid: 9002, name: 'python3 -m http.server 8001', startedAt: NOW - 20 * H }),
      fact(),
      fact({ id: 'task:n', kind: 'job', name: 'npm run dev', projectId: 'p2', project: 'Api', startedAt: NOW - 10 * 60_000, pid: null, startedBy: { chatId: 's2', chatName: 'Add login route', leadId: null, leadName: null, leadRole: null }, sessionId: 's2' }),
      fact({ id: 'chat:s1', kind: 'chat', name: 'A chat' }),
      fact({ id: 'task:h', kind: 'helper', name: 'A helper' }),
      fact({ id: 'task:old', kind: 'job', name: 'Stale', alive: 'record', canStop: false, canClear: true }),
    ]);
    const client = createFakeHost({
      'running.list': () => list,
      'running.resources': () => ({ at: 1, rows: [res('proc:s1:9001', 9001), res('proc:s1:9002', 9002, { ports: [8001], cpuPct: null })] }),
    });
    renderWithIdx(<RunningOnMac />, { client });
    const rows = await screen.findAllByTestId('running-row');
    expect(rows.map((r) => r.getAttribute('data-run-item'))).toEqual(['proc:s1:9001', 'proc:s1:9002', 'task:n']); // chat, helper and stale record are not listed
    await waitFor(() => expect(within(rows[0]!).getByTestId('running-facts').textContent).toContain('port 8000'));
    const first = within(rows[0]!).getByTestId('running-facts').textContent!;
    expect(first).toContain('running 46 h');
    expect(first).toContain('0.3% CPU');
    expect(first).toContain('21 MB');
    expect(first).toContain(RUN_WATCH.view.copy.longRun);
    expect(within(rows[1]!).getByTestId('running-facts').textContent).not.toContain('CPU'); // not read = left out, never 0
    expect(within(rows[2]!).getByTestId('running-facts').textContent).not.toContain(RUN_WATCH.view.copy.longRun);
    expect(within(rows[0]!).getByTestId('running-facts').className).not.toMatch(/attn|amber|warning|danger/);
  });

  it('the chat name opens that chat', async () => {
    const client = createFakeHost({ 'running.list': () => listOf([fact()]), 'running.resources': () => ({ at: 1, rows: [] }) });
    const { store } = renderWithIdx(<RunningOnMac />, { client, state: { sessions: { s1: { id: 's1', projectId: 'p1', title: 'Fix the pricing page', kind: 'claude' } }, projects: { p1: { id: 'p1', name: 'Website', path: '/w', kind: 'repo' } } } as never });
    const link = await screen.findByTestId('running-chat-link');
    expect(link).toHaveTextContent('Fix the pricing page');
    const before = store.getState().activeSessionId;
    link.click();
    await waitFor(() => expect(store.getState().activeSessionId === 's1' || store.getState().view === 'chat').toBe(true));
    expect(before === 's1' && store.getState().view === 'chat').toBe(false);
  });

  it('Stop asks once, and only the confirm stops that one program', async () => {
    const calls: string[] = [];
    const client = createFakeHost({
      'running.list': () => listOf([fact()]), 'running.resources': () => ({ at: 1, rows: [] }),
      'running.stop': (p) => { calls.push(p.id); return { stopped: true }; },
    });
    const { user } = renderWithIdx(<RunningOnMac />, { client });
    await user.click(await screen.findByTestId('running-stop'));
    expect(calls).toEqual([]);
    await user.click(await screen.findByTestId('running-keep'));
    expect(calls).toEqual([]);
    await user.click(await screen.findByTestId('running-stop'));
    await user.click(await screen.findByTestId('running-confirm'));
    await waitFor(() => expect(calls).toEqual(['proc:s1:9001']));
  });

  it('says so when nothing runs or Run watch is Off', async () => {
    const off = renderWithIdx(<RunningOnMac />, { client: createFakeHost({ 'running.list': () => EMPTY_RUN_LIST, 'running.resources': () => ({ at: 1, rows: [] }) }) });
    expect(await screen.findByTestId('running-off')).toBeTruthy();
    off.unmount();
    renderWithIdx(<RunningOnMac />, { client: createFakeHost({ 'running.list': () => ({ ...listOf([]) }), 'running.resources': () => ({ at: 1, rows: [] }) }) });
    expect(await screen.findByTestId('running-empty')).toBeTruthy();
  });

  it('the sidebar line shows only while something runs, counts only those programs, and opens the page', async () => {
    let list = listOf([]);
    const client = createFakeHost({ 'running.list': () => list });
    const { store } = renderWithIdx(<RunningFooterLine />, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'running.list')).toBe(true));
    expect(screen.queryByTestId('running-footer-line')).toBeNull();
    list = listOf([fact(), fact({ id: 'task:n', kind: 'job', pid: null }), fact({ id: 'chat:s1', kind: 'chat' })]);
    await act(async () => { client.emit('running.changed', { at: 1 }); });
    const line = await screen.findByTestId('running-footer-line');
    expect(line).toHaveTextContent('2 running');
    line.click();
    await waitFor(() => expect(store.getState().view).toBe('running'));
    list = listOf([]);
    await act(async () => { client.emit('running.changed', { at: 2 }); });
    await waitFor(() => expect(screen.queryByTestId('running-footer-line')).toBeNull());
  });

  it('Diagnostics links to the page', async () => {
    const client = createFakeHost({ 'processes.list': () => procs as never, 'running.list': () => EMPTY_RUN_LIST });
    const { user, store } = renderWithIdx(<RunningNow />, { client });
    await user.click(await screen.findByTestId('running-now-open-page'));
    expect(store.getState().view).toBe('running');
  });

  it('pure: rowFacts leaves out what was not read; runningOnMac keeps proven job kinds only', () => {
    const list = listOf([fact({ startedAt: NOW - 10 * 60_000 })]);
    expect(rowFacts(list.items[0]!, undefined, NOW)).toEqual(['running 10 min']);
    expect(runningOnMac(listOf([fact({ kind: 'worker' }), fact({ id: 'x', alive: 'record' })]).items)).toEqual([]);
  });
});
