import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BACKGROUND_JOBS, BACKGROUND_WORK, STUCK_JOBS } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { BackgroundWork, useDismissedJobs } from './BackgroundWork';
import { OverviewTab } from '../info/OverviewTab';
import { WorkTab } from '../info/WorkTab';
import { backgroundJobs, failedJobs, jobPercent, jobTitle, runningWork, stuckVerdict } from './jobs';
import type { TaskPart } from './timeline';
import { tipOf } from '../test/tooltip';

const task = (o: Partial<TaskPart> = {}): TaskPart => ({
  type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_bash', description: 'npm run dev', status: 'running', background: true, startedAt: Date.now() - 65_000, ...o,
});
const use = (id: string, description?: string) => makeMessage({ id: `m-${id}`, role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'nohup rclone copy a b &\necho started', ...(description ? { description } : {}) } }] as never });
const state = (tasks: TaskPart[], extra = [use('toolu_A', 'Upload the raw files')], status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [...extra, ...tasks.map((t, i) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts: i + 2 }))] },
});

/* IDX-1552: the thread says one line (BackgroundWork); the rows live in Details: a background task in Overview, the rest in Helpers. Both are rendered, as the window does. */
function Both() {
  return <div data-testid="bgboth"><BackgroundWork sessionId="s1" /><OverviewTab sessionId="s1" projectId="p1" goTo={() => {}} /><WorkTab sessionId="s1" projectId="p1" /></div>;
}
/** The rows are in the Details list: nothing to open. */
async function openJobs(_user: unknown): Promise<HTMLElement> {
  return screen.getByTestId('bgboth');
}

describe('ticket 393: Background work', () => {
  it('jobTitle: the description on the starting Bash call, else the first line of the task text', () => {
    const msgs = state([task()]).messages.s1;
    expect(jobTitle(task(), msgs)).toBe('Upload the raw files');
    expect(jobTitle(task({ toolUseId: 'nope', description: 'ffmpeg -i a.mov \\\n  b.mp4' }), msgs)).toBe('ffmpeg -i a.mov \\');
    expect(jobTitle(task({ toolUseId: undefined, description: '' }), [])).toBe('Background task');
  });
  it('IDX-1404: the starting call is not loaded (older than the newest page): the sentence kept on the task names the row, never "ls $D" / "done"', async () => {
    const BG = 'D="$HOME/x/map"; while true; do ls $D | wc -l; sleep 60; done';
    const t = task({ toolUseId: 'toolu_gone', description: BG, purpose: 'Watch the map worker output folder' });
    expect(jobTitle(t, [])).toBe('Watch the map worker output folder');
    expect(jobTitle({ ...t, purpose: undefined }, [])).not.toBe('Watch the map worker output folder');
    // A loaded call still wins (its sentence is the same one).
    expect(jobTitle(task({ purpose: 'Old words' }), state([task()]).messages.s1)).toBe('Upload the raw files');
    const { user } = renderWithIdx(<Both />, { state: state([t], []) });
    const strip = await openJobs(user);
    expect(strip).toHaveTextContent('Watch the map worker output folder');
    expect(strip).not.toHaveTextContent(/\bdone\b/);
  });
  it('ticket 632: a job with no description is named from the LAST command of its chain, paths cut to base names; the full command stays in the hover title', () => {
    const named = (description: string) => jobTitle(task({ toolUseId: undefined, description }), []);
    // ticket 1605: a file-writing fragment or a trailing echo never names a job.
    expect(named('cd /Users/someone/work && cat > pull2.py <<EOF')).toBe('Background task');
    expect(named('cd /Users/someone/work && python3 /Users/someone/work/pull2.py')).toBe('pull2 · someone');
    expect(named('export A=1; python3 ~/scripts/run.py --all')).toBe('run · all');
    expect(named('make build && echo "a && b"')).toBe('Background task');
    expect(named('Upload the raw files')).toBe('Upload the raw files');
    expect(named('cd /a/b')).toBe('cd b');
  });
  it('ticket 756: a script with no description reads as its name, the folder that tells it apart, and its key arguments', () => {
    const named = (description: string) => jobTitle(task({ toolUseId: undefined, description }), []);
    expect(named('python3 $O/anuj/month-pool/run_invites.py run --count 10')).toBe('run_invites · anuj · count 10');
    expect(named('python3 $O/li/month-pool/run_invites.py run --count 40')).toBe('run_invites · li · count 40');
    expect(named('Outreach 31-Oct: real replies, errors, stops, run ends')).toBe('Outreach 31-Oct: real replies, errors, stops, run ends');
  });
  it('IDX-884: a long sentence becomes a short name (the sentence is in the hover); a dev server has a plain name and no bar', async () => {
    const sentence = 'Start the console dev server on port 3000 so we can check the login page and watch the logs';
    const dev = makeMessage({ id: 'm-dev', role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id: 'toolu_D', name: 'Bash', input: { command: 'cd /x/console && npm run dev', description: sentence } }] as never });
    const s = state([task({ taskId: 'd', toolUseId: 'toolu_D', description: 'cd /x/console && npm run dev', summary: 'built 100% ready' })], [dev]);
    const { user } = renderWithIdx(<Both />, { state: s });
    const strip = await openJobs(user);
    const row = strip.querySelector('[data-bg-job="d"]') as HTMLElement;
    expect(row.querySelector('[data-bg-name]')).toHaveTextContent('Console dev server');
    expect(row.querySelector('[data-bg-name]')).not.toHaveAttribute('title');
    expect(tipOf(row.querySelector('[data-bg-name]')!)).toContain(sentence);
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('1m');
    expect(within(row).queryByRole('meter')).toBeNull();
    expect(within(row).getByRole('button', { name: /^Stop/ })).toBeInTheDocument();
  });
  it('jobPercent reads a percentage the job reported, and nothing else', () => {
    expect(jobPercent('Transferred 1.2 GiB / 8.0 GiB, 15%, 31 MiB/s')).toBe(15);
    expect(jobPercent('frame=120 fps=30')).toBeNull();
    expect(jobPercent('150% of nothing')).toBeNull();
    expect(jobPercent(undefined)).toBeNull();
  });
  it('lists running shells and monitors, not sub-agents or finished jobs; a waited-on foreground task is the live line\'s, not background work', () => {
    const msgs = state([task(), task({ taskId: 'b', taskType: 'monitor', description: 'tail log' }), task({ taskId: 'c', taskType: 'local_agent' }), task({ taskId: 'd', status: 'completed' }), task({ taskId: 'e', background: false })]).messages.s1;
    expect(backgroundJobs(msgs, true).map((t) => t.taskId).sort()).toEqual(['a', 'b']);
    expect(backgroundJobs(msgs, false).map((t) => t.taskId).sort()).toEqual(['a', 'b', 'e']);
  });
  it('shows name, clock, last reported line with a bar, Stop and output; shows no empty-output line when a job reported nothing (ticket 632)', async () => {
    const out = makeMessage({ id: 'r', role: 'user' as const, ts: 1, parts: [{ type: 'tool_result', id: 'toolu_B', output: 'Output is being written to: /tmp/b.output', isError: false }] as never });
    const s = state([task({ summary: 'Transferred 1.2 GiB / 8 GiB, 15%' }), task({ taskId: 'b', toolUseId: 'toolu_B', description: 'Encode 720p proxies' })]);
    s.messages.s1.push(out);
    const { user, client } = renderWithIdx(<Both />, { state: s });
    client.handlers['session.stopTask'] = () => undefined;
    // IDX-1552: the thread line says the count and the oldest; the rows are in the Details list.
    const strip = screen.getByTestId('bgboth');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent(/^2 running · oldest /);
    expect(strip.querySelector('[data-bg-job]')).not.toBeNull();
    const up = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(up).toHaveTextContent('Upload the raw files');
    expect(up).toHaveTextContent('1m');
    expect(within(up).getByRole('meter')).toHaveAttribute('aria-valuenow', '15');
    const enc = strip.querySelector('[data-bg-job="b"]') as HTMLElement;
    expect(enc.querySelector('[data-bg-line]')).toBeNull();
    expect(enc).not.toHaveTextContent('No output reported yet');
    expect(within(enc).queryByRole('meter')).toBeNull(); // never a made-up bar
    expect(within(enc).getByRole('button', { name: 'View log' })).toBeInTheDocument();
    // ticket 756: Stop is words, away from View log, and it asks. Escape, Cancel and Enter keep the job running.
    const stopBtn = within(up).getByRole('button', { name: /Stop Upload the raw files/ });
    // "Stop", no ellipsis: it still asks first.
    expect(stopBtn).toHaveTextContent(/^Stop$/);
    await user.click(stopBtn);
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(up).getByText(/Stop Upload the raw files\? It has been running/)).toBeInTheDocument();
    expect(within(up).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(up).queryByText(/It has been running/)).toBeNull();
    await user.click(stopBtn);
    await user.keyboard('{Escape}');
    expect(within(up).queryByText(/It has been running/)).toBeNull();
    await waitFor(() => expect(stopBtn).toHaveFocus());
    await user.click(stopBtn);
    await user.click(within(up).getByRole('button', { name: 'Cancel' }));
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    await user.click(stopBtn);
    await user.click(within(up).getByRole('button', { name: 'Stop' }));
    expect(client.calls.find((c) => c.method === 'session.stopTask')?.params).toMatchObject({ sessionId: 's1', taskId: 'a' });
  });
  it('ticket 399: the row shows the last 3 lines of the job output (asked of the host, never read here), its percent, n of m and ETA; the raw command only on hover', async () => {
    const asked: unknown[] = [];
    const s = state([task({ summary: 'old SDK line' })]);
    const client = createFakeHost();
    client.handlers['session.jobTail'] = (p: unknown) => { asked.push(p); return { lines: ['copied a.mov', 'copied b.mov', 'Transferred 12/50, 24%, ETA 3m10s'] }; };
    const { user } = renderWithIdx(<Both />, { state: s, client });
    await openJobs(user);
    const row = await waitFor(() => { const r = screen.getByTestId('bgboth').querySelector('[data-bg-job="a"]') as HTMLElement; expect(r.querySelectorAll('[data-bg-tail]').length).toBe(1); return r; });
    expect(row.querySelector('[data-bg-tail]')?.textContent).toBe('Transferred 12/50, 24%, ETA 3m10s');
    expect(row).not.toHaveTextContent('old SDK line');
    expect(within(row).getByRole('meter')).toHaveAttribute('aria-valuenow', '24');
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('12 of 50 · ETA 3m10s');
    expect(row.querySelector('[data-bg-name]')).not.toHaveAttribute('title');
    expect(tipOf(row.querySelector('[data-bg-name]')!)).toBe('Command: npm run dev');
    expect(asked[0]).toEqual({ sessionId: 's1', taskId: 'a' });
  });
  it('an older tail read cannot replace a newer one', async () => {
    vi.useFakeTimers();
    const pending: Array<(v: { lines: string[] }) => void> = [];
    const client = createFakeHost();
    client.handlers['session.jobTail'] = () => new Promise<{ lines: string[] }>((resolve) => { pending.push(resolve); });
    const view = renderWithIdx(<WorkTab sessionId="s1" projectId="p1" />, { state: state([task()]), client });
    // One list of rows, so one reader of the tail (ticket 2067: Overview and Work each list the job).
    await act(async () => { await Promise.resolve(); });
    expect(pending.length).toBeGreaterThanOrEqual(1);
    await act(async () => { vi.advanceTimersByTime(BACKGROUND_JOBS.tailPollMs); await Promise.resolve(); });
    expect(pending.length).toBeGreaterThanOrEqual(2);
    await act(async () => { pending[1]!({ lines: ['fresh tail'] }); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[data-bg-tail]')?.textContent).toBe('fresh tail');
    await act(async () => { pending[0]!({ lines: [] }); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[data-bg-tail]')?.textContent).toBe('fresh tail');
    view.unmount();
    vi.useRealTimers();
  });
  it('ticket 945: a running job whose output has not changed for the stuck minutes, with no processor sample, says "No output for …" with Keep waiting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const client = createFakeHost();
      client.handlers['session.jobTail'] = () => ({ lines: ['waiting for upload slot'] });
      const { user } = renderWithIdx(<Both />, { state: state([task()]), client });
      await openJobs(user);
      const row = await waitFor(() => { const r = screen.getByTestId('bgboth').querySelector('[data-bg-job="a"]') as HTMLElement; expect(r.querySelector('[data-bg-tail]')).not.toBeNull(); return r; });
      expect(row.querySelector('[data-bg-silent]')).toBeNull();
      await act(async () => { vi.setSystemTime(Date.now() + (STUCK_JOBS.capMinutes + 1) * 60_000); vi.advanceTimersByTime(5_000); });
      await waitFor(() => expect(row.querySelector('[data-bg-silent]')).toHaveTextContent(BACKGROUND_WORK.silent('')));
      expect(row.querySelector('[data-bg-stuck-label]')).toBeNull();
      await user.click(row.querySelector('[data-bg-keep-waiting]') as HTMLElement);
      expect(row.querySelector('[data-bg-silent]')).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('ticket 398: a detached job (found in the command) reads as a shell job with the note on hover; no Stop without a pid', async () => {
    const s = state([
      task({ taskId: 'detached-x-0', toolUseId: 'tx', taskType: 'detached_shell', detached: true, pid: 4242, description: 'nohup python3 /w/pull2.py > up.log 2>&1' }),
      task({ taskId: 'detached-y-0', toolUseId: 'ty', taskType: 'detached_shell', detached: true, description: 'serve.sh' }),
    ], []);
    const { user } = renderWithIdx(<Both />, { state: s });
    await openJobs(user);
    const x = screen.getByTestId('bgboth').querySelector('[data-bg-job="detached-x-0"]') as HTMLElement;
    expect(x).toHaveAttribute('data-bg-detached');
    expect(x.querySelector('[data-bg-name]')).toHaveTextContent('pull2');
    expect(tipOf(x.querySelector('[data-bg-name]')!)).toMatch(/^Command: nohup python3 \/w\/pull2.py > up.log 2>&1\nStarted with & in a command/);
    expect(within(x).getByRole('button', { name: /Stop pull2/ })).toBeInTheDocument();
    const y = screen.getByTestId('bgboth').querySelector('[data-bg-job="detached-y-0"]') as HTMLElement;
    expect(within(y).queryByRole('button', { name: /Stop/ })).toBeNull();
  });
  it('ticket 632: runningWork is the one count: shells, monitors and sub-agents left running; a sub-agent row opens Details', async () => {
    const s = state([task(), task({ taskId: 'c', toolUseId: 'toolu_C', taskType: 'local_agent', description: 'Review the diff' }), task({ taskId: 'd', status: 'completed' }), task({ taskId: 'e', background: false })], undefined, 'working');
    expect(runningWork(s.messages.s1, true).map((t) => t.taskId).sort()).toEqual(['a', 'c']);
    const { user } = renderWithIdx(<Both />, { state: s });
    const strip = screen.getByTestId('bgboth');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent('2 running');
    await openJobs(user);
    expect(within(strip.querySelector('[data-bg-job="c"]') as HTMLElement).getByRole('button', { name: 'Open in Details' })).toBeInTheDocument();
  });
  it('ticket 755: a running sub-agent shows its progress line on the row, then the step it is on when the model line is gone', async () => {
    const agent = task({ taskId: 'c', toolUseId: 'toolu_C', taskType: 'local_agent', description: 'Review the diff', summary: 'Checking the login tests', lastTool: 'Read', tokens: 21300 });
    // A shell job runs beside it, so the strip is drawn (with only agents running, the reply's agents block says it instead).
    const s = state([agent, task({ taskId: 'sh', toolUseId: 'toolu_SH', taskType: 'local_bash', description: 'npm run watch' })], [], 'working');
    const { user, store } = renderWithIdx(<Both />, { state: s });
    const strip = await openJobs(user);
    const row = () => strip.querySelector('[data-bg-job="c"]') as HTMLElement;
    expect(row().querySelector('[data-bg-line]')).toHaveTextContent('Checking the login tests');
    expect(row().textContent).not.toMatch(/tokens/);
    expect(tipOf(row().querySelector('[data-bg-name]')!)).toContain('21.3k tokens');
    act(() => {
      store.setState((st) => ({
        messages: { ...st.messages, s1: st.messages.s1!.map((m) => m.id === 'task:c' ? { ...m, parts: m.parts.map((p) => (p.type === 'task' ? { ...p, summary: undefined } : p)) } : m) },
      }));
    });
    expect(row().querySelector('[data-bg-line]')).toHaveTextContent('Using Read');
    expect(row().querySelector('[data-bg-line]')).not.toHaveTextContent('Checking the login tests');
  });
  it('is not there when nothing runs', () => {
    renderWithIdx(<Both />, { state: state([task({ status: 'completed' })]) });
    expect(screen.queryByTestId('background-work')).toBeNull();
  });
  it('IDX-1627: a failed job nobody must act on is a quiet "Failed" mark: counted nowhere, no amber, no Needs you, dismissable', async () => {
    useDismissedJobs.setState({ ids: [] });
    const s = state([task({ status: 'failed', endedAt: Date.now() - 120_000, error: 'exit code 1' }), task({ taskId: 'b', toolUseId: 'toolu_B', description: 'Encode 720p proxies' })]);
    expect(failedJobs(s.messages.s1).map((t) => t.taskId)).toEqual(['a']);
    const client = createFakeHost();
    const asked: unknown[] = [];
    client.handlers['session.jobTail'] = (p: unknown) => { asked.push(p); return { lines: ['Traceback (most recent call last):', 'KeyError: channel_id'] }; };
    const { user } = renderWithIdx(<Both />, { state: s, client });
    const strip = screen.getByTestId('bgboth');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent('1 running');
    await openJobs(user);
    expect(strip.querySelector('[data-bg-failed-count]')).toBeNull(); // not counted
    const row = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(row).toHaveAttribute('data-bg-failed');
    expect(row).toHaveAttribute('data-bg-quiet');
    expect(row).not.toHaveAttribute('data-attention');
    expect(row.querySelector('[data-bg-needs-you]')).toBeNull();
    expect(row.querySelector('[data-bg-state]')).toHaveTextContent('Failed');
    expect(row.querySelector('[data-bg-state]')?.className).not.toContain('danger');
    expect(row.querySelector('[data-bg-tell]')).toBeNull();
    expect(row).toHaveTextContent('Upload the raw files');
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('ended 2m ago');
    await waitFor(() => expect([...row.querySelectorAll('[data-bg-tail]')].map((e) => e.textContent)).toEqual(['KeyError: channel_id']));
    expect(asked.filter((p) => (p as { taskId: string }).taskId === 'a')).toHaveLength(1); // read once: a failed job's output does not change
    await user.click(within(row).getByRole('button', { name: 'Dismiss: Upload the raw files' }));
    expect(strip.querySelector('[data-bg-job="a"]')).toBeNull();
    expect(useDismissedJobs.getState().ids).toEqual(['a']);
  });
  it('IDX-1627: a failed job that needs the person shows one calm line and three choices; Tell the agent puts the name and last lines in the box and sends nothing', async () => {
    useDismissedJobs.setState({ ids: [] });
    const s = state([task({ status: 'failed', needsYou: true, endedAt: Date.now() - 120_000, error: 'exit code 1' })]);
    const client = createFakeHost();
    client.handlers['session.jobTail'] = () => ({ lines: ['Traceback (most recent call last):', 'KeyError: channel_id'] });
    client.handlers['attention.dismiss'] = () => undefined;
    const { user, store } = renderWithIdx(<Both />, { state: { ...s, projects: { p1: { id: 'p1', name: 'P' } }, sessions: { s1: { id: 's1', projectId: 'p1' } } } as never, client });
    const strip = screen.getByTestId('bgboth');
    expect(strip.querySelector('[data-bg-failed-count]')).toHaveTextContent('1 failed');
    await openJobs(user);
    const row = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(row).toHaveAttribute('data-attention', 'needs_you');
    expect(row.querySelector('[data-bg-calm]')).toHaveTextContent(/failed and the agent is not working on it/);
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(expect.arrayContaining(['Tell the agent', 'View log', 'Dismiss']));
    await user.click(within(row).getByRole('button', { name: 'Tell the agent' }));
    await waitFor(() => expect(store.getState().composerInsert?.text).toMatch(/Upload the raw files[\s\S]*KeyError: channel_id/));
    expect(client.calls.find((c) => c.method === 'session.send')).toBeUndefined(); // sends nothing
    await user.click(within(row).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'attention.dismiss')).toBeDefined());
    expect(useDismissedJobs.getState().ids).toEqual(['a']);
  });
  it('IDX-644: with nothing running, a quiet failed job alone still shows its row (not counted); its error line stands in when there is no output file', async () => {
    useDismissedJobs.setState({ ids: [] });
    const { user } = renderWithIdx(<Both />, { state: state([task({ status: 'failed', endedAt: Date.now(), error: 'exit code 2' }), task({ taskId: 'z', status: 'completed' })]) });
    const strip = screen.getByTestId('bgboth');
    expect(strip.querySelector('[data-bg-failed-count]')).toBeNull();
    expect(strip.querySelector('[data-bg-summary]')).toBeNull(); // a quiet failure alone never puts a line in the thread
    await openJobs(user);
    expect(strip.querySelector('[data-bg-job="a"] [data-bg-line]')).toHaveTextContent('exit code 2');
    expect(strip.querySelector('[data-bg-job="z"]')).toBeNull();
  });

  it('IDX-687: a loop waiting on its own pgrep pattern shows a calm "Possibly stuck" label, a reason and Stop that asks first', async () => {
    const loop = 'until ! pgrep -f "release-watch.sh 0.1.50"; do sleep 15; done';
    const call = makeMessage({ id: 'm-loop', role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id: 'toolu_L', name: 'Bash', input: { command: loop, description: 'Waiting on release watch' } }] as never });
    const s = state([task({ taskId: 'loop', toolUseId: 'toolu_L', description: 'Waiting on release watch', startedAt: Date.now() - 7 * 3_600_000 }), task({ taskId: 'ok', toolUseId: 'toolu_A' })], [call, use('toolu_A', 'Upload the raw files')]);
    const { user, client } = renderWithIdx(<Both />, { state: s });
    client.handlers['session.stopTask'] = () => undefined;
    await openJobs(user);
    const row = screen.getByTestId('bgboth').querySelector('[data-bg-job="loop"]') as HTMLElement;
    expect(row.querySelector('[data-bg-stuck-label]')).toHaveTextContent('Possibly stuck · 7h');
    expect(row.querySelector('[data-bg-stuck]')).toHaveTextContent('can never finish');
    expect(screen.getByTestId('bgboth').querySelector('[data-bg-job="ok"] [data-bg-stuck-label]')).toBeNull();
    await user.click(row.querySelector('[data-bg-stuck-stop]') as HTMLElement);
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(row).getByText(/Stop Waiting on release watch\? It has been running 7h/)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Stop' }).className).toContain('text-danger-text');
    expect(row).toHaveAttribute('data-bg-long');
    await user.click(within(row).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.stopTask')?.params).toMatchObject({ taskId: 'loop' }));
  });

  it('ticket 758: silence plus ~0 processor use is Possibly stuck; a job still working stays quiet', () => {
    const t = task({ startedAt: 0, description: 'node batch.mjs' });
    const min = 60_000;
    expect(stuckVerdict(t, [], 31 * min, 0, 30, { pct: 0, quietMs: 31 * min })?.kind).toBe('idle');
    expect(stuckVerdict(t, [], 31 * min, 0, 30, { pct: 40, quietMs: 0 })).toBeNull();
    expect(stuckVerdict(t, [], 31 * min, 0, 30, null)).toBeNull();
    expect(stuckVerdict(t, [], 31 * min, 0, 30, { pct: 0, quietMs: min })).toBeNull();
  });
});
