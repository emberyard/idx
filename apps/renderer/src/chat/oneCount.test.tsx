import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SubagentTree } from '../subagents/SubagentTree';
import { BackgroundWork } from './BackgroundWork';
import { RunningTray } from './ChatStatus';
import { isRunningWork, runningWork, runningWorkCount } from './jobs';
import { liveStatus, type LiveStatusInput } from './liveStatus';
import type { TaskPart } from './timeline';

// IDX-755: one chat, one running count. The same transcript is read by the header chip, the Background work list, the sidebar fold and the live line.
const NOW = Date.now();
const task = (o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_bash', description: 'npm run dev', status: 'running', background: true, startedAt: NOW - 65_000, ...o });
const taskMsg = (t: TaskPart, i: number) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts: i + 2 });
const agentCall = makeMessage({ id: 'm-ag', role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id: 'toolu_AG', name: 'Agent', input: { subagent_type: 'explorer', description: 'Read the sidebar copy', prompt: 'p' } }] as never });
const tasks = [
  task({ taskId: 'a', startedAt: NOW - 90_000 }),
  task({ taskId: 'b', startedAt: NOW - 80_000, taskType: 'monitor', description: 'tail the log' }),
  task({ taskId: 'c', startedAt: NOW - 70_000, toolUseId: 'toolu_AG', taskType: 'local_agent', subagentType: 'explorer', description: 'Read the sidebar copy' }),
  task({ taskId: 'd', status: 'completed', description: 'finished' }),
  task({ taskId: 'e', background: false, description: 'the turn waits on this' }),
];
const messages = [agentCall, ...tasks.map(taskMsg)];
const session = makeSession({ id: 's1', projectId: 'p1', status: 'working' });
const st = { activeProjectId: 'p1', sessions: { s1: session }, messages: { s1: messages } };

describe('IDX-755: one running count for one chat', () => {
  it('the selector counts shells, monitors and a background sub-agent; a finished task and one the turn waits on are not counted', () => {
    expect(runningWorkCount(messages, true)).toBe(3);
    expect(runningWork(messages, true).map((t) => t.taskId)).toEqual(['a', 'b', 'c']);
    // Once the turn is over nothing is "waited on": the stale foreground task is listed too.
    expect(runningWorkCount(messages, false)).toBe(4);
    expect(isRunningWork(task({ status: 'failed' }), false)).toBe(false);
    expect(isRunningWork(task({ background: false }), true)).toBe(false);
    expect(runningWorkCount([], true)).toBe(0);
  });

  it('the Background work list, the sidebar fold, the header tray and the live line all say that number', () => {
    const n = runningWorkCount(messages, true);
    const list = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: st });
    expect(screen.getByTestId('background-work').querySelector('[data-bg-summary]')).toHaveTextContent(`${n} running`);
    list.unmount();
    const tree = renderWithIdx(<SubagentTree session={session} nested={false} />, { state: st });
    expect(tree.container.querySelector('[data-sub-count]')).toHaveTextContent(`${n} running`);
    tree.unmount();
    renderWithIdx(<RunningTray sessionId="s1" />, { state: st });
    expect(screen.getByRole('button', { name: /running/ })).toHaveTextContent(`${n} running`);
    const input: LiveStatusInput = {
      status: 'working', connection: 'open', items: [], messages, activity: undefined, pending: 0, sending: 0, lastSignalAt: undefined, now: NOW,
    };
    const s = liveStatus(input);
    expect(s?.extra.join(' ')).toContain(`${n} running`);
  });
});
