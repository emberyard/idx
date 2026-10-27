import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { BackgroundWork, useDismissedJobs } from './BackgroundWork';
import { backgroundJobs, failedJobs, jobPercent, jobTitle, runningWork } from './jobs';
import type { TaskPart } from './timeline';

const task = (o: Partial<TaskPart> = {}): TaskPart => ({
  type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_bash', description: 'npm run dev', status: 'running', background: true, startedAt: Date.now() - 65_000, ...o,
});
const use = (id: string, description?: string) => makeMessage({ id: `m-${id}`, role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'nohup rclone copy a b &\necho started', ...(description ? { description } : {}) } }] as never });
const state = (tasks: TaskPart[], extra = [use('toolu_A', 'Upload the raw files')], status: 'idle' | 'working' = 'idle') => ({
  activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [...extra, ...tasks.map((t, i) => makeMessage({ id: `task:${t.taskId}`, role: 'system' as const, parts: [t], ts: i + 2 }))] },
});

describe('ticket 393: Background work', () => {
  it('jobTitle: the description on the starting Bash call, else the first line of the task text', () => {
    const msgs = state([task()]).messages.s1;
    expect(jobTitle(task(), msgs)).toBe('Upload the raw files');
    expect(jobTitle(task({ toolUseId: 'nope', description: 'ffmpeg -i a.mov \\\n  b.mp4' }), msgs)).toBe('ffmpeg -i a.mov \\');
    expect(jobTitle(task({ toolUseId: undefined, description: '' }), [])).toBe('Background job');
  });
  it('ticket 632: a job with no description is named from the LAST command of its chain, paths cut to base names; the full command stays in the hover title', () => {
    const named = (description: string) => jobTitle(task({ toolUseId: undefined, description }), []);
    expect(named('cd /Users/someone/work && cat > pull2.py <<EOF')).toBe('cat > pull2.py');
    expect(named('cd /Users/someone/work && python3 /Users/someone/work/pull2.py')).toBe('python3 pull2.py');
    expect(named('export A=1; python3 ~/scripts/run.py --all')).toBe('python3 run.py --all');
    expect(named('make build && echo "a && b"')).toBe('echo "a && b"');
    expect(named('Upload the raw files')).toBe('Upload the raw files');
    expect(named('cd /a/b')).toBe('cd b');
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
    const { user, client } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    client.handlers['session.stopTask'] = () => undefined;
    const strip = screen.getByTestId('background-work');
    expect(within(strip).getByText('Background work')).toBeInTheDocument();
    expect(strip.querySelector('[data-bg-header]')).toHaveTextContent('2 running');
    const up = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(up).toHaveTextContent('Upload the raw files');
    expect(up).toHaveTextContent('1m');
    expect(within(up).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '15');
    const enc = strip.querySelector('[data-bg-job="b"]') as HTMLElement;
    expect(enc.querySelector('[data-bg-line]')).toBeNull();
    expect(enc).not.toHaveTextContent('No output reported yet');
    expect(within(enc).queryByRole('progressbar')).toBeNull(); // never a made-up bar
    expect(within(enc).getByRole('button', { name: /Open output/ })).toBeInTheDocument();
    // ticket 632: Stop asks first; Escape and Cancel keep the job running, and focus returns to the Stop button
    const stopBtn = within(up).getByRole('button', { name: /Stop Upload the raw files/ });
    await user.click(stopBtn);
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(up).getByText('Stop this job?')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(within(up).queryByText('Stop this job?')).toBeNull();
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
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s, client });
    const row = await waitFor(() => { const r = screen.getByTestId('background-work').querySelector('[data-bg-job="a"]') as HTMLElement; expect(r.querySelectorAll('[data-bg-tail]').length).toBe(3); return r; });
    expect([...row.querySelectorAll('[data-bg-tail]')].map((e) => e.textContent)).toEqual(['copied a.mov', 'copied b.mov', 'Transferred 12/50, 24%, ETA 3m10s']);
    expect(row).not.toHaveTextContent('old SDK line');
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '24');
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('12 of 50 · ETA 3m10s');
    expect(row.querySelector('[data-bg-name]')).toHaveAttribute('title', 'Command: npm run dev');
    expect(asked[0]).toEqual({ sessionId: 's1', taskId: 'a' });
  });
  it('ticket 398: a detached job (found in the command) reads as a shell job with the note on hover; no Stop without a pid', () => {
    const s = state([
      task({ taskId: 'detached-x-0', toolUseId: 'tx', taskType: 'detached_shell', detached: true, pid: 4242, description: 'nohup python3 /w/pull2.py > up.log 2>&1' }),
      task({ taskId: 'detached-y-0', toolUseId: 'ty', taskType: 'detached_shell', detached: true, description: 'serve.sh' }),
    ], []);
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    const x = screen.getByTestId('background-work').querySelector('[data-bg-job="detached-x-0"]') as HTMLElement;
    expect(x).toHaveAttribute('data-bg-detached');
    expect(x.querySelector('[data-bg-name]')).toHaveTextContent('python3 pull2.py');
    expect(x.querySelector('[data-bg-name]')?.getAttribute('title')).toMatch(/^Command: nohup python3 \/w\/pull2.py > up.log 2>&1\nStarted with & in a shell command/);
    expect(within(x).getByRole('button', { name: /Stop python3 pull2.py/ })).toBeInTheDocument();
    const y = screen.getByTestId('background-work').querySelector('[data-bg-job="detached-y-0"]') as HTMLElement;
    expect(within(y).queryByRole('button', { name: /Stop/ })).toBeNull();
  });
  it('ticket 632: runningWork is the one count: shells, monitors and sub-agents left running; a sub-agent row opens Details', () => {
    const s = state([task(), task({ taskId: 'c', toolUseId: 'toolu_C', taskType: 'local_agent', description: 'Review the diff' }), task({ taskId: 'd', status: 'completed' }), task({ taskId: 'e', background: false })], undefined, 'working');
    expect(runningWork(s.messages.s1, true).map((t) => t.taskId).sort()).toEqual(['a', 'c']);
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    const strip = screen.getByTestId('background-work');
    expect(strip.querySelector('[data-bg-header]')).toHaveTextContent('2 running');
    expect(within(strip.querySelector('[data-bg-job="c"]') as HTMLElement).getByRole('button', { name: /Open in Details: Review the diff/ })).toBeInTheDocument();
  });
  it('is not there when nothing runs', () => {
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state([task({ status: 'completed' })]) });
    expect(screen.queryByTestId('background-work')).toBeNull();
  });
  it('IDX-644: a failed job stays in its own chat as a failed row with its last lines, next to the running count, until dismissed', async () => {
    useDismissedJobs.setState({ ids: [] });
    const s = state([task({ status: 'failed', endedAt: Date.now() - 120_000, error: 'exit code 1' }), task({ taskId: 'b', toolUseId: 'toolu_B', description: 'Encode 720p proxies' })]);
    expect(failedJobs(s.messages.s1).map((t) => t.taskId)).toEqual(['a']);
    const client = createFakeHost();
    const asked: unknown[] = [];
    client.handlers['session.jobTail'] = (p: unknown) => { asked.push(p); return { lines: ['Traceback (most recent call last):', 'KeyError: channel_id'] }; };
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s, client });
    const strip = screen.getByTestId('background-work');
    expect(strip.querySelector('[data-bg-header]')).toHaveTextContent('1 running');
    expect(strip.querySelector('[data-bg-failed-count]')).toHaveTextContent('1 failed');
    const row = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(row).toHaveAttribute('data-bg-failed');
    expect(row.querySelector('[data-bg-state]')).toHaveTextContent('Failed');
    expect(row).toHaveTextContent('Upload the raw files');
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('ended 2m ago');
    await waitFor(() => expect([...row.querySelectorAll('[data-bg-tail]')].map((e) => e.textContent)).toEqual(['Traceback (most recent call last):', 'KeyError: channel_id']));
    expect(asked.filter((p) => (p as { taskId: string }).taskId === 'a')).toHaveLength(1); // read once: a failed job's output does not change
    await user.click(within(row).getByRole('button', { name: 'Dismiss: Upload the raw files' }));
    expect(strip.querySelector('[data-bg-job="a"]')).toBeNull();
    expect(screen.getByTestId('background-work').querySelector('[data-bg-failed-count]')).toBeNull();
    expect(useDismissedJobs.getState().ids).toEqual(['a']);
  });
  it('IDX-644: with nothing running, a failed job alone still shows the card; its error line stands in when there is no output file', () => {
    useDismissedJobs.setState({ ids: [] });
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state([task({ status: 'failed', endedAt: Date.now(), error: 'exit code 2' }), task({ taskId: 'z', status: 'completed' })]) });
    const strip = screen.getByTestId('background-work');
    expect(strip.querySelector('[data-bg-header]')).not.toHaveTextContent('running');
    expect(strip.querySelector('[data-bg-job="a"] [data-bg-line]')).toHaveTextContent('exit code 2');
    expect(strip.querySelector('[data-bg-job="z"]')).toBeNull();
  });

  it('IDX-687: a loop waiting on its own pgrep pattern shows a calm "Possibly stuck" label, a reason and Stop that asks first', async () => {
    const loop = 'until ! pgrep -f "release-watch.sh 0.1.50"; do sleep 15; done';
    const call = makeMessage({ id: 'm-loop', role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id: 'toolu_L', name: 'Bash', input: { command: loop, description: 'Waiting on release watch' } }] as never });
    const s = state([task({ taskId: 'loop', toolUseId: 'toolu_L', description: 'Waiting on release watch', startedAt: Date.now() - 7 * 3_600_000 }), task({ taskId: 'ok', toolUseId: 'toolu_A' })], [call, use('toolu_A', 'Upload the raw files')]);
    const { user, client } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    client.handlers['session.stopTask'] = () => undefined;
    const row = screen.getByTestId('background-work').querySelector('[data-bg-job="loop"]') as HTMLElement;
    expect(row.querySelector('[data-bg-stuck-label]')).toHaveTextContent('Possibly stuck · 7h');
    expect(row.querySelector('[data-bg-stuck]')).toHaveTextContent('can never finish');
    expect(screen.getByTestId('background-work').querySelector('[data-bg-job="ok"] [data-bg-stuck-label]')).toBeNull();
    await user.click(row.querySelector('[data-bg-stuck-stop]') as HTMLElement);
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(row).getByText('Stop this job?')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.stopTask')?.params).toMatchObject({ taskId: 'loop' }));
  });
});
