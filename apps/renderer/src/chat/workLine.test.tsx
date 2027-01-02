import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkTab } from '../info/WorkTab';
import { resetInfoTab, useInfoTab } from '../info/infoTab';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { LiveStatusLine } from './LiveStatusLine';
import type { TaskPart } from './timeline';
import { buildTimeline } from './timeline';

/* ticket 2067: however much runs behind a chat, its foot is ONE line; the rows are the Work list's. */
const task = (n: number, o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: `t${n}`, taskType: 'local_bash', description: `npm run job-${n}`, status: 'running', background: true, startedAt: Date.now() - 65_000, ...o });
const chat = (tasks: TaskPart[]) => {
  const messages = tasks.map((t, i) => makeMessage({ id: `task:${t.taskId}`, sessionId: 's1', role: 'system', parts: [t], ts: i + 1 }));
  return { messages, state: { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done' }) }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } } } };
};
const twelve = Array.from({ length: 12 }, (_, i) => task(i));

afterEach(() => { act(() => resetInfoTab()); });

describe('ticket 2067: one line at the foot of the chat', () => {
  it('twelve tasks are one button with the count and the time; a press opens the Work list, which has all twelve with Stop', async () => {
    const { messages, state } = chat([...twelve, task(99, { status: 'completed' })]);
    const { user } = renderWithIdx(<><LiveStatusLine sessionId="s1" items={buildTimeline(messages, false)} /><WorkTab sessionId="s1" projectId="p1" /></>, { state });
    const line = screen.getByTestId('live-status');
    const button = screen.getByRole('button', { name: '12 background tasks. Open the list in Details' });
    expect(line).toContainElement(button);
    expect(button.textContent).toBe('12 background tasks1m 5s');
    expect(line.parentElement!.querySelectorAll('[data-bg-job], li')).toHaveLength(0);
    await user.click(button);
    expect(useInfoTab.getState().tab).toBe('work');
    const rows = document.querySelectorAll('[data-work-tasks] [data-bg-job]');
    expect(rows).toHaveLength(12);
    expect(document.querySelectorAll('[data-work-tasks] [data-bg-stop]')).toHaveLength(12);
    await user.click(rows[0]!.querySelector('[data-bg-command]') as HTMLElement);
    expect(rows[0]!.querySelector('[data-bg-command-text]')).toHaveTextContent(/^npm run job-/);
  });

  it('a failed job that needs the person adds a short word to the line and no row; a quiet failure adds nothing', () => {
    const failed = (n: number, needsYou: boolean) => task(n, { status: 'failed', needsYou, endedAt: Date.now() });
    const { messages, state } = chat([task(1), failed(2, true), failed(3, false)]);
    renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(messages, false)} />, { state });
    expect(screen.getByRole('button', { name: '1 background task \u00b7 1 failed. Open the list in Details' })).toBeInTheDocument();
    expect(screen.getByTestId('live-status').parentElement!.querySelectorAll('li')).toHaveLength(0);
  });

  it('nothing running: no line', () => {
    const { messages, state } = chat([task(1, { status: 'completed' })]);
    renderWithIdx(<LiveStatusLine sessionId="s1" items={buildTimeline(messages, false)} />, { state });
    expect(screen.queryByTestId('live-status')).toBeNull();
  });
});
