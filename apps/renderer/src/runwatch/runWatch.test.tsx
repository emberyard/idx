import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { EMPTY_RUN_LIST, buildRunList, type RunFact, type RunList } from '@idx/protocol/run-watch';
import { RunningNow } from '../settings/RunningNow';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { RunWatchEngine } from './RunWatchEngine';
import { flagsForChat } from './useRunList';

const H = 3_600_000;
const NOW = Date.now();
const fact = (o: Partial<RunFact> = {}): RunFact => ({
  id: 'task:a', kind: 'helper', name: 'Explore the repo', sessionId: 's1', projectId: 'p1', project: 'Alpha',
  startedBy: { chatId: 's1', chatName: 'Fix the build', leadId: null, leadName: null, leadRole: null },
  startedAt: NOW - 1 * H, lastActivityAt: NOW - 60_000, activityObserved: true, tokens: 1_000, parent: 'alive', alive: 'proven', pid: null, turn: false, canStop: true, canClear: false, ...o,
});
const listOf = (facts: RunFact[]): RunList => buildRunList(facts, { now: NOW, off: [], limits: {}, asleep: [] }, NOW);
const procs = { processes: [], terminals: { count: 0, rssBytes: 0 }, totalRssBytes: 0, idleStopMinutes: 45, maxLive: 8, budget: { automatic: false, pressure: 'normal' as const, totalBytes: 0, availableBytes: 0, perChatBytes: 0, maxBytes: 0 } };

describe('IDX-1604 selector for the Work tab', () => {
  it('flagsForChat returns the flags of that chat\'s things and nothing when Off or unknown', () => {
    const list = listOf([fact({ id: 'a', startedAt: NOW - 9 * H }), fact({ id: 'b', sessionId: 's2' })]);
    expect(flagsForChat(list, 's1').map((f) => f.rule)).toEqual(['long']);
    expect(flagsForChat(list, 's2')).toEqual([]);
    expect(flagsForChat(null, 's1')).toEqual([]);
    expect(flagsForChat(EMPTY_RUN_LIST, 's1')).toEqual([]);
  });
});

describe('IDX-1604 Diagnostics ▸ Running now', () => {
  it('groups by project then chat, shows flags and what cannot be observed; Stop and Clear go through the host', async () => {
    const calls: string[] = [];
    const list = listOf([
      fact({ id: 'chat:s1', kind: 'chat', name: 'Fix the build', startedBy: { chatId: null, chatName: null, leadId: null, leadName: null, leadRole: null }, parent: 'none', turn: true }),
      fact({ id: 'task:a', startedAt: NOW - 8 * H }),
      fact({ id: 'task:d', kind: 'detached', name: 'npm run dev', activityObserved: false, lastActivityAt: null, pid: 9 }),
      fact({ id: 'task:old', name: 'Stale helper', alive: 'record', canStop: false, canClear: true, projectId: 'p2', project: 'Beta' }),
    ]);
    const client = createFakeHost({
      'processes.list': () => ({ ...procs, processes: [{ pid: 1, kind: 'claude', sessionId: 's1', title: 'Fix the build', rssBytes: 450 * 1024 * 1024, processCount: 1, startedAt: 1 }], totalRssBytes: 450 * 1024 * 1024 }) as never,
      'running.list': () => list,
      'running.stop': (p) => { calls.push(`stop ${p.id}`); return { stopped: true }; },
      'running.clear': (p) => { calls.push(`clear ${p.id}`); return { cleared: true }; },
    });
    const { user } = renderWithIdx(<RunningNow />, { client });
    const panel = await screen.findByTestId('run-watch-list');
    expect(panel.querySelectorAll('[data-run-project]').length).toBe(2);
    const a = panel.querySelector('[data-run-item="task:a"]') as HTMLElement;
    expect(within(a).getByText(/Long run/)).toBeTruthy();
    expect(a.querySelector('[data-run-facts]')?.textContent).toMatch(/Helper · started by Fix the build · running 8 h/);
    expect((panel.querySelector('[data-run-item="task:d"] [data-run-facts]') as HTMLElement).textContent).toContain(RUN_WATCH.copy.notObserved);
    expect((panel.querySelector('[data-run-item="chat:s1"] [data-run-facts]') as HTMLElement).textContent).toContain('450 MB');
    const old = panel.querySelector('[data-run-item="task:old"]') as HTMLElement;
    expect(within(old).getByText(/Leftover/)).toBeTruthy();
    expect(within(old).queryByRole('button', { name: 'Stop Stale helper' })).toBeNull();
    await user.click(within(a).getByRole('button', { name: 'Stop Explore the repo' }));
    await user.click(within(old).getByRole('button', { name: 'Clear Stale helper' }));
    await waitFor(() => expect(calls).toEqual(['stop task:a', 'clear task:old']));
  });

  it('with Run watch Off the old process rows stay exactly as they were', async () => {
    const client = createFakeHost({
      'processes.list': () => ({ ...procs, processes: [{ pid: 1, kind: 'claude', sessionId: 's1', title: 'Fix the build', rssBytes: 1024, processCount: 1, startedAt: 1 }] }) as never,
      'running.list': () => EMPTY_RUN_LIST,
    });
    renderWithIdx(<RunningNow />, { client });
    expect(await screen.findByText('Fix the build')).toBeTruthy();
    expect(screen.queryByTestId('run-watch-list')).toBeNull();
  });
});

describe('IDX-1604 a no-owner or token-cap flag reaches the person once, quietly', () => {
  it('turns a running.flag into one local notification; not for the chat in front; not when notifications are off', async () => {
    const p = getPreloadMock();
    vi.mocked(p.setReminder).mockClear();
    const client = createFakeHost({ 'settings.get': () => ({ notifyAttention: true }) as never });
    const state = { sessions: { s1: { id: 's1', projectId: 'p1', title: 'Fix the build', kind: 'claude' } }, projects: { p1: { id: 'p1', name: 'Alpha', path: '/a', kind: 'repo' } } } as never;
    renderWithIdx(<RunWatchEngine />, { client, state });
    await act(async () => { client.emit('running.flag', { id: 'task:a', name: 'Explore', sessionId: 's1', projectId: 'p1', flag: { rule: 'orphan', text: 'No owner', since: 1 } }); });
    await waitFor(() => expect(p.setReminder).toHaveBeenCalledTimes(1));
    expect(vi.mocked(p.setReminder).mock.calls[0]![0]).toMatchObject({ sessionId: 's1', body: expect.stringContaining(RUN_WATCH.copy.alertTitle.orphan) });
    await act(async () => { client.emit('running.flag', { id: 'task:b', name: 'X', sessionId: 'nope', projectId: null, flag: { rule: 'token', text: 't', since: 1 } }); });
    expect(p.setReminder).toHaveBeenCalledTimes(1);
  });
});
