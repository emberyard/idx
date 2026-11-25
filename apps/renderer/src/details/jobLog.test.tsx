import { BACKGROUND_JOBS, BACKGROUND_WORK } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../host/rpc';
import { BackgroundWork } from '../chat/BackgroundWork';
import { RunningTray } from '../chat/ChatStatus';
import type { TaskPart } from '../chat/timeline';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DetailsView } from './DetailsView';
import { detailsMemory, resetDetailsMemoryForTests } from './detailsMemory';

/**
 * IDX-1410 (owner, 25 Nov): "View log" under a background row handed `b85740z0m.output` to macOS, which has no app for it ("There is no
 * application set to open the document"). Every place that opens a job's output now opens its log in Details; nothing goes to another app.
 */
const OUT = '/private/tmp/claude-501/-Users-r-site/tasks/b85740z0m.output';
const task = (o: Partial<TaskPart> = {}): TaskPart => ({
  type: 'task', taskId: 'b85740z0m', toolUseId: 'toolu_W', taskType: 'local_bash', description: 'until [ -f a.done ] || [ -f b.done ]; do sleep 5; done', purpose: 'Wake when either worker finishes',
  status: 'running', background: true, startedAt: Date.now() - 65_000, outputFile: OUT, ...o,
});
const state = (tasks: TaskPart[], extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov' }) },
  messages: { s1: tasks.map((t, i): Message => ({ ...makeMessage({ id: `task:${t.taskId}`, role: 'system', parts: [t], ts: i + 2 }), sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  ...extra,
});
const openStrip = async (user: { click: (el: Element) => Promise<void> }): Promise<HTMLElement> => {
  const strip = screen.getByTestId('background-work');
  const toggle = strip.querySelector('[data-bg-toggle]') as HTMLElement;
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
  return strip;
};

beforeEach(() => { resetDetailsMemoryForTests(); vi.mocked(getPreloadMock().openInEditor).mockClear(); vi.mocked(getPreloadMock().revealInFinder).mockClear(); });

describe('IDX-1410: View log opens the log inside IDX', () => {
  it('a running background row: View log opens the job in Details and hands nothing to another app', async () => {
    const { user, store } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state([task()]) });
    const strip = await openStrip(user);
    const row = strip.querySelector('[data-bg-job="b85740z0m"]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: BACKGROUND_WORK.viewLog }));
    expect(getPreloadMock().openInEditor).not.toHaveBeenCalled();
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'job', id: 'b85740z0m' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
  });

  it('a failed background row: View log opens the job in Details too', async () => {
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state([task({ status: 'failed', endedAt: Date.now() - 1000, error: 'exit 1' })]) });
    const strip = await openStrip(user);
    const row = strip.querySelector('[data-bg-failed]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: BACKGROUND_WORK.viewLog }));
    expect(getPreloadMock().openInEditor).not.toHaveBeenCalled();
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'job', id: 'b85740z0m' });
  });

  it('the Running list (header chip): the row\'s log button opens Details and closes the list', async () => {
    const { user } = renderWithIdx(<RunningTray sessionId="s1" />, { state: state([task()]) });
    await user.click(screen.getByTestId('running-badge'));
    const tray = screen.getByRole('dialog');
    await user.click(within(tray.querySelector('[data-task="b85740z0m"]') as HTMLElement).getByRole('button', { name: /^View log/ }));
    expect(getPreloadMock().openInEditor).not.toHaveBeenCalled();
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'job', id: 'b85740z0m' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the Details log: asks the host for the full log (never reads a file itself), shows every line with blanks, live while running; Reveal and Copy path', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      detailsMemory.open('s1', { kind: 'job', id: 'b85740z0m' });
      let n = 0;
      const client = createFakeHost();
      client.handlers['session.jobTail'] = () => { n += 1; return { lines: ['worker a: 10/40', '', `worker b: ${n}/40`] }; };
      const { user } = renderWithIdx(<DetailsView projectId="p1" />, { client, state: state([task()], { rightPanel: { open: true, tab: 'details' } }) });
      const view = await screen.findByTestId('job-log-view');
      await waitFor(() => expect(within(view).getByTestId('output-lines')).toHaveTextContent('worker b: 1/40'));
      const asked = client.calls.filter((c) => c.method === 'session.jobTail');
      expect(asked[0]?.params).toEqual({ sessionId: 's1', taskId: 'b85740z0m', full: true });
      expect(view.querySelectorAll('[data-line]')).toHaveLength(3);
      expect(view).toHaveTextContent('Wake when either worker finishes');
      expect(view.querySelector('[data-job-log-live]')).not.toBeNull();
      expect(view.querySelector('[data-job-log-path]')).toHaveTextContent(OUT);
      await act(async () => { vi.advanceTimersByTime(BACKGROUND_JOBS.tailPollMs + 10); });
      await waitFor(() => expect(within(view).getByTestId('output-lines')).toHaveTextContent('worker b: 2/40'));
      await user.click(within(view).getByRole('button', { name: /Reveal in Finder|Show in folder/ }));
      expect(getPreloadMock().revealInFinder).toHaveBeenCalledWith(OUT);
      expect(getPreloadMock().openInEditor).not.toHaveBeenCalled();
      expect(document.querySelector('[data-details-tab="job:b85740z0m"]')).toHaveTextContent('Log · Wake when either worker finishes');
    } finally { vi.useRealTimers(); }
  });

  it('a finished job is read once; a refused or missing file says why in words; only the end of a long log is said', async () => {
    detailsMemory.open('s1', { kind: 'job', id: 'b85740z0m' });
    const client = createFakeHost();
    client.handlers['session.jobTail'] = () => ({ lines: ['done'], truncated: true });
    renderWithIdx(<DetailsView projectId="p1" />, { client, state: state([task({ status: 'completed', endedAt: Date.now() })], { rightPanel: { open: true, tab: 'details' } }) });
    const view = await screen.findByTestId('job-log-view');
    await waitFor(() => expect(view.querySelector('[data-job-log-truncated]')).toHaveTextContent(`last ${BACKGROUND_JOBS.logLines.toLocaleString('en-US')} lines`));
    expect(view.querySelector('[data-job-log-live]')).toBeNull();
    expect(client.calls.filter((c) => c.method === 'session.jobTail')).toHaveLength(1);
  });

  it('refused: the reason in words, nothing else opened', async () => {
    detailsMemory.open('s1', { kind: 'job', id: 'b85740z0m' });
    const client = createFakeHost();
    client.handlers['session.jobTail'] = () => ({ lines: [], reason: 'refused' });
    renderWithIdx(<DetailsView projectId="p1" />, { client, state: state([task({ status: 'completed', endedAt: Date.now() })], { rightPanel: { open: true, tab: 'details' } }) });
    const view = await screen.findByTestId('job-log-view');
    await waitFor(() => expect(view).toHaveTextContent(BACKGROUND_WORK.log.refused));
    expect(getPreloadMock().openInEditor).not.toHaveBeenCalled();
  });

  it('a read that fails says so with Try again (no dead end); Try again reads again', async () => {
    detailsMemory.open('s1', { kind: 'job', id: 'b85740z0m' });
    const client = createFakeHost();
    let fail = true;
    client.handlers['session.jobTail'] = () => { if (fail) throw new Error('host busy'); return { lines: ['back'] }; };
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { client, state: state([task({ status: 'completed', endedAt: Date.now() })], { rightPanel: { open: true, tab: 'details' } }) });
    const view = await screen.findByTestId('job-log-view');
    await waitFor(() => expect(view).toHaveTextContent(BACKGROUND_WORK.log.failed));
    fail = false;
    await user.click(within(view).getByRole('button', { name: BACKGROUND_WORK.log.retry }));
    await waitFor(() => expect(within(view).getByTestId('output-lines')).toHaveTextContent('back'));
  });
});
