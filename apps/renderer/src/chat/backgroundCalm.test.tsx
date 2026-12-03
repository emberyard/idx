import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { BackgroundWork, useBackgroundAsk, useDismissedJobs } from './BackgroundWork';
import { BackgroundList } from './BackgroundCalm';
import type { TaskPart } from './timeline';

/* IDX-1552: one calm line in the thread, a bounded scrolling list in Details. */
const NOW = Date.now();
const task = (o: Partial<TaskPart>): TaskPart => ({ type: 'task', taskId: 'a', taskType: 'local_agent', description: 'RELRUN30 full live run', status: 'running', background: true, startedAt: NOW - 600_000, ...o });
const taskMsg = (t: TaskPart, ts: number) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts });
const user = makeMessage({ id: 'u1', role: 'user' as const, ts: 1, parts: [{ type: 'text', text: 'go' }] as never });
const stateOf = (tasks: TaskPart[], status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', projects: {}, profiles: [], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [user, ...tasks.map((t, i) => taskMsg(t, i + 2))] },
});
const jobs = (n: number, name = 'node batch.mjs', status: TaskPart['status'] = 'running'): TaskPart[] =>
  Array.from({ length: n }, (_, i) => task({ taskId: `j${status}${i}`, taskType: 'local_bash', description: `${name} ${i}`, status, startedAt: NOW - 100_000 + i, endedAt: status === 'running' ? undefined : NOW - 1000 }));
function Both() {
  return <div data-testid="both"><div data-testid="thread-scroll"><BackgroundWork sessionId="s1" /></div><BackgroundList sessionId="s1" /></div>;
}

describe('calm Background work', () => {
  it('the thread is one line with the counts, whatever the number of jobs; it has no rows', () => {
    const few = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: stateOf([task({ taskId: 'w' }), ...jobs(3)]) as never });
    const fewHtml = screen.getByTestId('background-work').querySelectorAll('li').length;
    few.unmount();
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: stateOf([task({ taskId: 'w' }), ...jobs(60)]) as never });
    const block = screen.getByTestId('background-work');
    expect(block.querySelector('[data-bg-summary]')?.textContent).toMatch(/^61 running · oldest /);
    expect(block.querySelectorAll('li').length).toBe(fewHtml);
    expect(block.querySelectorAll('li')).toHaveLength(0);
    expect(block.querySelector('[data-bg-workers]')).toHaveTextContent('RELRUN30 full live run');
  });

  it('nothing opens by itself: showing the line and the list leaves Details closed until the line is pressed', () => {
    const { store } = renderWithIdx(<Both />, { state: stateOf([task({ taskId: 'w' }), ...jobs(5)]) as never });
    expect(store.getState().rightPanel.open).toBe(false);
    expect(useBackgroundAsk.getState().openedByLine).toBe(false);
    fireEvent.click(within(screen.getByTestId('thread-scroll')).getByRole('button'));
    expect(store.getState().rightPanel.open).toBe(true);
  });

  it('with 60 jobs, opening the list leaves the transcript block, its height and its scroll position unchanged', () => {
    const { store } = renderWithIdx(<Both />, { state: stateOf([task({ taskId: 'w' }), ...jobs(60)]) as never });
    const scroll = screen.getByTestId('thread-scroll');
    Object.defineProperty(scroll, 'scrollHeight', { value: 4000, configurable: true });
    scroll.scrollTop = 1234;
    const before = scroll.innerHTML;
    fireEvent.click(within(scroll).getByRole('button'));
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'info' });
    expect(scroll.innerHTML).toBe(before); // nothing in the thread changed: no rows, no expanded state
    expect(scroll.scrollTop).toBe(1234);
    expect(scroll.scrollHeight).toBe(4000);
    expect(scroll.querySelectorAll('[data-bg-job]')).toHaveLength(0);
  });

  it('the list is a region with a capped height of its own, so a long list scrolls instead of growing', () => {
    renderWithIdx(<BackgroundList sessionId="s1" />, { state: stateOf([task({ taskId: 'w' }), ...jobs(60)]) as never });
    const region = screen.getByRole('region', { name: 'Background work list' });
    expect(region).toHaveAttribute('data-bg-region');
    expect(region.style.maxHeight).toBe('45vh');
    expect(region.className).toContain('overflow-y-auto');
    expect(region).toHaveAttribute('tabindex', '0'); // reachable and scrollable by keyboard
  });

  it('IDX-1627: failed jobs come first; only the one the host marked needsYou is Needs you, a quiet one is a muted Failed mark', () => {
    useDismissedJobs.setState({ ids: [] });
    const { container } = renderWithIdx(<BackgroundList sessionId="s1" />, { state: stateOf([task({ taskId: 'w' }),
      task({ taskId: 'quiet', taskType: 'local_bash', description: 'node quiet.mjs', status: 'failed', endedAt: NOW - 1000, error: 'exit code 1' }),
      task({ taskId: 'bad', taskType: 'local_bash', description: 'node broken.mjs', status: 'failed', needsYou: true, endedAt: NOW - 5000, error: 'exit code 1' })]) as never });
    const rows = [...container.querySelectorAll('[data-bg-list] > li')] as HTMLElement[];
    expect(rows[0]).toHaveAttribute('data-bg-job', 'bad');
    expect(rows[0]).toHaveAttribute('data-attention', 'needs_you');
    expect(rows[0]!.querySelector('[data-bg-needs-you]')).toHaveTextContent('Needs you');
    expect(rows[0]!.querySelector('[data-bg-state]')?.className).toContain('text-danger-text');
    expect(rows[1]).toHaveAttribute('data-bg-job', 'quiet');
    expect(rows[1]).not.toHaveAttribute('data-attention');
    expect(rows[1]!.querySelector('[data-bg-needs-you]')).toBeNull();
  });

  it('running work is newest first', () => {
    const { container } = renderWithIdx(<BackgroundList sessionId="s1" />, { state: stateOf([task({ taskId: 'old', description: 'Old worker', startedAt: NOW - 900_000 }), task({ taskId: 'new', description: 'New worker', startedAt: NOW - 100_000 })]) as never });
    expect([...container.querySelectorAll('[data-bg-group] [data-bg-name]')].map((e) => e.textContent)).toEqual(['New worker', 'Old worker']);
  });

  it('identical jobs fold into one row with a count; a few distinct jobs stay single rows', () => {
    const same = Array.from({ length: 5 }, (_, i) => task({ taskId: `s${i}`, taskType: 'local_bash', description: 'node same.mjs', startedAt: NOW - 50_000 + i }));
    const { container } = renderWithIdx(<BackgroundList sessionId="s1" />, { state: stateOf([task({ taskId: 'w', startedAt: NOW - 400_000 }), ...same, task({ taskId: 'other', taskType: 'local_bash', description: 'node unlike.mjs', startedAt: NOW - 40_000 })]) as never });
    fireEvent.click(screen.getByRole('button', { name: /6 jobs/ })); // the worker's own fold
    const fold = container.querySelector('[data-bg-same]') as HTMLElement;
    expect(fold).toHaveAttribute('data-bg-same', '5');
    expect(fold).toHaveTextContent('same ×5 · 5 running');
    expect(container.querySelectorAll('[data-bg-same]')).toHaveLength(1);
  });

  it('Esc in the list returns the keyboard to the message box and closes the panel the line opened', () => {
    const { store } = renderWithIdx(<Both />, { state: stateOf([task({ taskId: 'w' }), ...jobs(2)]) as never });
    fireEvent.click(within(screen.getByTestId('thread-scroll')).getByRole('button'));
    expect(useBackgroundAsk.getState().openedByLine).toBe(true);
    const region = screen.getByRole('region', { name: 'Background work list' });
    expect(region).toHaveFocus(); // the ask put the keyboard on the list
    const focusBefore = store.getState().composerFocus;
    act(() => { fireEvent.keyDown(region, { key: 'Escape' }); });
    expect(store.getState().composerFocus).toBe(focusBefore + 1);
    expect(store.getState().rightPanel.open).toBe(false);
    expect(useBackgroundAsk.getState().openedByLine).toBe(false);
  });
});
