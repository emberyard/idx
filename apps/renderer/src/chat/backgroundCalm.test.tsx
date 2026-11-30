import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { BackgroundWork } from './BackgroundWork';
import { BackgroundList } from './BackgroundCalm';
import { useBgCalm } from './bgCalmMode';
import type { TaskPart } from './timeline';

/* ticket 1552 (design options, not shipped): one line in the thread, the list in Details. */
const NOW = Date.now();
const task = (o: Partial<TaskPart>): TaskPart => ({ type: 'task', taskId: 'a', taskType: 'local_agent', description: 'RELRUN30 full live run', status: 'running', background: true, startedAt: NOW - 600_000, ...o });
const taskMsg = (t: TaskPart, ts: number) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts });
const user = makeMessage({ id: 'u1', role: 'user' as const, ts: 1, parts: [{ type: 'text', text: 'go' }] as never });
const procs = [
  { sessionId: 's1', pid: 11, startedAt: NOW - 60_000, alive: true, kind: 'job' as const, program: 'gtimeout -k 30 1200 live-lock.sh x pnpm live:menus menus-out', name: 'gtimeout -k 30 1200 live-lock.sh x pnpm live:menus menus-out', statusPath: '/tmp/s' },
  { sessionId: 's1', pid: 12, startedAt: NOW - 120_000, alive: false, endedAt: NOW - 90_000, kind: 'job' as const, program: 'node watchdog.mjs 1', name: 'node watchdog.mjs 1' },
];
const state = { activeProjectId: 'p1', projects: {}, profiles: [], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messages: { s1: [user, taskMsg(task({ taskId: 'w' }), 2), taskMsg(task({ taskId: 'w2', description: 'REDFIX30 known red suites', startedAt: NOW - 500_000 }), 3)] }, chatAgents: { s1: procs } };

afterEach(() => act(() => useBgCalm.getState().set('off')));

describe('calm Background work', () => {
  it('the thread is one line, workers named, no list; the old block is unchanged while off', () => {
    act(() => useBgCalm.getState().set('A'));
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state as never });
    const block = screen.getByTestId('background-work');
    expect(block.querySelector('[data-bg-summary]')?.textContent).toMatch(/^3 running · 1 finished · oldest /);
    expect(block.querySelector('[data-bg-workers]')).toHaveTextContent('RELRUN30 full live run, REDFIX30 known red suites');
    expect(block.querySelectorAll('li')).toHaveLength(0);
    expect(block.querySelector('[data-bg-strip]')).toBeNull();
  });
  it('option B adds a strip with one segment per running item', () => {
    act(() => useBgCalm.getState().set('B'));
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state as never });
    expect(screen.getByTestId('background-work').querySelectorAll('[data-bg-seg]')).toHaveLength(3);
  });
  it('Details: workers first, the job under the worker closed with a count, finished in one row with plain names', () => {
    act(() => useBgCalm.getState().set('A'));
    const { container } = renderWithIdx(<BackgroundList sessionId="s1" />, { state: state as never });
    expect([...container.querySelectorAll('[data-bg-group] [data-bg-kind=worker] [data-bg-name]')].map((e) => e.textContent)).toEqual(['RELRUN30 full live run', 'REDFIX30 known red suites']);
    expect(container).toHaveTextContent('1 job');
    expect(container).toHaveTextContent('1 finished');
    expect(container.querySelector('[data-bg-kind=job] [data-bg-name]')).toBeNull(); // folded: closed by default
  });
});
