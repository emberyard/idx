import { screen, within } from '@testing-library/react';
import { TASKS_CHIP } from '#config';
import { describe, expect, it } from 'vitest';
import { RailBody } from '../app/ApprovalsRail';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { nestUnder, RunningTray } from './ChatStatus';
import type { TaskPart } from './timeline';

const task = (o: Partial<TaskPart> = {}): TaskPart => ({
  type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_bash', description: 'npm run dev', status: 'running', background: false, startedAt: 1000, ...o,
});
const state = (tasks: TaskPart[]) => ({
  activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
  messages: { s1: tasks.map((t, i) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts: i + 1 })) },
});

describe('ticket 200: background tasks', () => {
  it('a foreground task the turn waits on can be sent to the background (the terminal Ctrl+B); one already there cannot', async () => {
    const { user, client } = renderWithIdx(<RunningTray sessionId="s1" />, { state: state([task(), task({ taskId: 'b', toolUseId: 'toolu_B', description: 'watch', background: true })]) });
    client.handlers['session.moveToBackground'] = () => ({ moved: true });
    await user.click(screen.getByTestId('running-badge'));
    const fg = document.querySelector('[data-task="a"]') as HTMLElement;
    const bg = document.querySelector('[data-task="b"]') as HTMLElement;
    expect(within(bg).queryByRole('button', { name: /to the background/ })).toBeNull();
    await user.click(within(fg).getByRole('button', { name: 'Move npm run dev to the background' }));
    expect(client.calls.find((c) => c.method === 'session.moveToBackground')?.params).toEqual({ sessionId: 's1', toolUseId: 'toolu_A' });
  });

  it('a task launched by another sits right under it, indented', () => {
    const list = nestUnder([task({ taskId: 'c', parentTaskId: 'p', description: 'child' }), task({ taskId: 'x', description: 'other' }), task({ taskId: 'p', description: 'parent' })]);
    expect(list.map((r) => [r.task.taskId, r.nested])).toEqual([['x', false], ['p', false], ['c', true]]);
    // an unknown parent is no parent
    expect(nestUnder([task({ taskId: 'c', parentTaskId: 'gone' })]).map((r) => r.nested)).toEqual([false]);
  });

  it('the Needs-you rail says how many tasks run behind a working chat', () => {
    const s = state([task(), task({ taskId: 'b', background: true }), task({ taskId: 'c', status: 'completed' })]);
    renderWithIdx(<RailBody waiting={[]} working={[s.sessions.s1]} />, { state: s });
    expect(screen.getByRole('button', { name: /Show/ })).toHaveTextContent('Working · 2 tasks running');
  });
});

describe('ticket 396 / ticket 632: the header chip says what it counts, in the same words as Background work', () => {
  it('finished jobs only: no chip (the chat menu opens the list); running: "N running" with a tooltip that explains it', async () => {
    renderWithIdx(<RunningTray sessionId="s1" />, { state: state([task({ taskId: 'a', status: 'completed' })]) });
    expect(screen.queryByTestId('running-badge')).toBeNull();
  });
  it('counts what is left running (a task the turn waits on is listed apart, not counted)', async () => {
    const { user } = renderWithIdx(<RunningTray sessionId="s1" />, { state: state([task(), task({ taskId: 'b', background: true }), task({ taskId: 'c', background: true })]) });
    const chip = screen.getByTestId('running-badge');
    expect(chip).toHaveTextContent('2 running');
    expect(chip).toHaveAttribute('title', expect.stringMatching(/2 running, 1 finished\. Click for the list/));
    await user.click(chip);
    const tray = screen.getByRole('dialog', { name: 'Jobs and sub-agents of this chat' });
    expect(tray).toHaveTextContent(TASKS_CHIP.inTurn);
  });
});
