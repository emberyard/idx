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

/** The list is one summary line until it is opened. */
async function openJobs(user: { click: (el: Element) => Promise<void> }): Promise<HTMLElement> {
  const strip = screen.getByTestId('background-work');
  const toggle = strip.querySelector('[data-bg-toggle]') as HTMLElement;
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle);
  return strip;
}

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
    expect(named('cd /Users/someone/work && python3 /Users/someone/work/pull2.py')).toBe('pull2 · someone');
    expect(named('export A=1; python3 ~/scripts/run.py --all')).toBe('run · all');
    expect(named('make build && echo "a && b"')).toBe('echo "a && b"');
    expect(named('Upload the raw files')).toBe('Upload the raw files');
    expect(named('cd /a/b')).toBe('cd b');
  });
  it('ticket 756: a script with no description reads as its name, the folder that tells it apart, and its key arguments', () => {
    const named = (description: string) => jobTitle(task({ toolUseId: undefined, description }), []);
    expect(named('python3 $O/anuj/month-pool/run_invites.py run --count 10')).toBe('run_invites · anuj · count 10');
    expect(named('python3 $O/li/month-pool/run_invites.py run --count 40')).toBe('run_invites · li · count 40');
    expect(named('Outreach 31-Oct: real replies, errors, stops, run ends')).toBe('Outreach 31-Oct: real replies, errors, stops, run ends');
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
    const folded = screen.getByTestId('background-work');
    expect(folded.querySelector('[data-bg-job]')).toBeNull();
    expect(folded.querySelector('[data-bg-summary]')).toHaveTextContent(/Background work · 2 running · oldest/);
    const strip = await openJobs(user);
    expect(strip.querySelector('[data-bg-header]')).toHaveTextContent('Background work · 2 running');
    const up = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(up).toHaveTextContent('Upload the raw files');
    expect(up).toHaveTextContent('1m');
    expect(within(up).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '15');
    const enc = strip.querySelector('[data-bg-job="b"]') as HTMLElement;
    expect(enc.querySelector('[data-bg-line]')).toBeNull();
    expect(enc).not.toHaveTextContent('No output reported yet');
    expect(within(enc).queryByRole('progressbar')).toBeNull(); // never a made-up bar
    expect(within(enc).getByRole('button', { name: 'View log' })).toBeInTheDocument();
    expect(up.querySelector('[data-bg-state]')).toHaveTextContent('Running');
    // ticket 756: Stop is words, away from View log, and it asks. Escape, Cancel and Enter keep the job running.
    const stopBtn = within(up).getByRole('button', { name: /Stop Upload the raw files/ });
    expect(stopBtn).toHaveTextContent('Stop…');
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
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s, client });
    await openJobs(user);
    const row = await waitFor(() => { const r = screen.getByTestId('background-work').querySelector('[data-bg-job="a"]') as HTMLElement; expect(r.querySelectorAll('[data-bg-tail]').length).toBe(1); return r; });
    expect(row.querySelector('[data-bg-tail]')?.textContent).toBe('Transferred 12/50, 24%, ETA 3m10s');
    expect(row).not.toHaveTextContent('old SDK line');
    expect(within(row).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '24');
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('12 of 50 · ETA 3m10s');
    expect(row.querySelector('[data-bg-name]')).toHaveAttribute('title', 'Command: npm run dev');
    expect(asked[0]).toEqual({ sessionId: 's1', taskId: 'a' });
  });
  it('ticket 398: a detached job (found in the command) reads as a shell job with the note on hover; no Stop without a pid', async () => {
    const s = state([
      task({ taskId: 'detached-x-0', toolUseId: 'tx', taskType: 'detached_shell', detached: true, pid: 4242, description: 'nohup python3 /w/pull2.py > up.log 2>&1' }),
      task({ taskId: 'detached-y-0', toolUseId: 'ty', taskType: 'detached_shell', detached: true, description: 'serve.sh' }),
    ], []);
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    await openJobs(user);
    const x = screen.getByTestId('background-work').querySelector('[data-bg-job="detached-x-0"]') as HTMLElement;
    expect(x).toHaveAttribute('data-bg-detached');
    expect(x.querySelector('[data-bg-name]')).toHaveTextContent('pull2');
    expect(x.querySelector('[data-bg-name]')?.getAttribute('title')).toMatch(/^Command: nohup python3 \/w\/pull2.py > up.log 2>&1\nStarted with & in a shell command/);
    expect(within(x).getByRole('button', { name: /Stop pull2/ })).toBeInTheDocument();
    const y = screen.getByTestId('background-work').querySelector('[data-bg-job="detached-y-0"]') as HTMLElement;
    expect(within(y).queryByRole('button', { name: /Stop/ })).toBeNull();
  });
  it('ticket 632: runningWork is the one count: shells, monitors and sub-agents left running; a sub-agent row opens Details', async () => {
    const s = state([task(), task({ taskId: 'c', toolUseId: 'toolu_C', taskType: 'local_agent', description: 'Review the diff' }), task({ taskId: 'd', status: 'completed' }), task({ taskId: 'e', background: false })], undefined, 'working');
    expect(runningWork(s.messages.s1, true).map((t) => t.taskId).sort()).toEqual(['a']);
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    const strip = screen.getByTestId('background-work');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent('Background work · 1 running');
    await openJobs(user);
    expect(strip.querySelector('[data-bg-job="c"]')).toBeNull();
  });
  it('is not there when nothing runs', () => {
    renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state([task({ status: 'completed' })]) });
    expect(screen.queryByTestId('background-work')).toBeNull();
  });
  it('IDX-644: a failed job stays in its own chat as a failed row with its last line, next to the running count, until dismissed', async () => {
    useDismissedJobs.setState({ ids: [] });
    const s = state([task({ status: 'failed', endedAt: Date.now() - 120_000, error: 'exit code 1' }), task({ taskId: 'b', toolUseId: 'toolu_B', description: 'Encode 720p proxies' })]);
    expect(failedJobs(s.messages.s1).map((t) => t.taskId)).toEqual(['a']);
    const client = createFakeHost();
    const asked: unknown[] = [];
    client.handlers['session.jobTail'] = (p: unknown) => { asked.push(p); return { lines: ['Traceback (most recent call last):', 'KeyError: channel_id'] }; };
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s, client });
    const strip = screen.getByTestId('background-work');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent('Background work · 1 running');
    await openJobs(user);
    expect(strip.querySelector('[data-bg-failed-count]')).toHaveTextContent('1 failed');
    const row = strip.querySelector('[data-bg-job="a"]') as HTMLElement;
    expect(row).toHaveAttribute('data-bg-failed');
    expect(row.querySelector('[data-bg-state]')).toHaveTextContent('Failed');
    expect(row).toHaveTextContent('Upload the raw files');
    expect(row.querySelector('[data-bg-meta]')).toHaveTextContent('ended 2m ago');
    await waitFor(() => expect([...row.querySelectorAll('[data-bg-tail]')].map((e) => e.textContent)).toEqual(['KeyError: channel_id']));
    expect(asked.filter((p) => (p as { taskId: string }).taskId === 'a')).toHaveLength(1); // read once: a failed job's output does not change
    await user.click(within(row).getByRole('button', { name: 'Dismiss: Upload the raw files' }));
    expect(strip.querySelector('[data-bg-job="a"]')).toBeNull();
    expect(screen.getByTestId('background-work').querySelector('[data-bg-failed-count]')).toBeNull();
    expect(useDismissedJobs.getState().ids).toEqual(['a']);
  });
  it('IDX-644: with nothing running, a failed job alone still shows the card; its error line stands in when there is no output file', async () => {
    useDismissedJobs.setState({ ids: [] });
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: state([task({ status: 'failed', endedAt: Date.now(), error: 'exit code 2' }), task({ taskId: 'z', status: 'completed' })]) });
    const strip = screen.getByTestId('background-work');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent('1 failed');
    expect(strip.querySelector('[data-bg-summary]')).not.toHaveTextContent('running');
    await openJobs(user);
    expect(strip.querySelector('[data-bg-job="a"] [data-bg-line]')).toHaveTextContent('exit code 2');
    expect(strip.querySelector('[data-bg-job="z"]')).toBeNull();
  });

  it('ticket 756: a monitor is a Watcher with one labelled Stop, a paced silence is Quiet once, and a stopped job is not listed', async () => {
    const call = makeMessage({ id: 'm-pace', role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id: 'toolu_P', name: 'Bash', input: { command: 'python3 $O/anuj/month-pool/run_invites.py run --count 10', description: 'run invites' } }] as never });
    const s = state([
      task({ taskId: 'pace', toolUseId: 'toolu_P', description: 'python3 $O/anuj/month-pool/run_invites.py run --count 10', summary: 'sleeping until the next send', startedAt: Date.now() - 32 * 60_000 }),
      task({ taskId: 'watch', toolUseId: undefined, taskType: 'monitor', description: 'Outreach 31-Oct: real replies, errors, stops, run ends' }),
      task({ taskId: 'gone', status: 'stopped', description: 'stopped already' }),
    ], [call]);
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    const strip = await openJobs(user);
    expect(strip.querySelector('[data-bg-job="gone"]')).toBeNull();
    const pace = strip.querySelector('[data-bg-job="pace"]') as HTMLElement;
    expect(pace.querySelector('[data-bg-stuck-label]')).toBeNull();
    expect(pace.querySelector('[data-bg-stuck]')).toHaveTextContent(/Quiet for/);
    expect(pace.querySelectorAll('[data-bg-meta]')).toHaveLength(1);
    expect(pace.querySelector('[data-bg-line]')).toHaveTextContent('sleeping until the next send');
    expect(pace.querySelectorAll('[data-bg-stop]')).toHaveLength(1);
    const watch = strip.querySelector('[data-bg-job="watch"]') as HTMLElement;
    expect(watch).toHaveAttribute('data-bg-kind', 'watcher');
    expect(watch.querySelector('[data-bg-state]')).toHaveTextContent('Watcher');
    expect(within(watch).getByRole('button', { name: /Stop Outreach/ })).toHaveTextContent('Stop…');
    expect(watch.querySelectorAll('button')).toHaveLength(1);
  });
  it('IDX-687: a loop waiting on its own pgrep pattern shows a calm "Possibly stuck" label, a reason and Stop that asks first', async () => {
    const loop = 'until ! pgrep -f "release-watch.sh 0.1.50"; do sleep 15; done';
    const call = makeMessage({ id: 'm-loop', role: 'assistant' as const, ts: 1, parts: [{ type: 'tool_use', id: 'toolu_L', name: 'Bash', input: { command: loop, description: 'Waiting on release watch' } }] as never });
    const s = state([task({ taskId: 'loop', toolUseId: 'toolu_L', description: 'Waiting on release watch', startedAt: Date.now() - 7 * 3_600_000 }), task({ taskId: 'ok', toolUseId: 'toolu_A' })], [call, use('toolu_A', 'Upload the raw files')]);
    const { user, client } = renderWithIdx(<BackgroundWork sessionId="s1" />, { state: s });
    client.handlers['session.stopTask'] = () => undefined;
    await openJobs(user);
    const row = screen.getByTestId('background-work').querySelector('[data-bg-job="loop"]') as HTMLElement;
    expect(row.querySelector('[data-bg-stuck-label]')).toHaveTextContent('Possibly stuck');
    expect(row.querySelectorAll('[data-bg-stop]')).toHaveLength(1);
    expect(row.querySelector('[data-bg-meta]')?.textContent).toMatch(/^7h/);
    expect(row.querySelector('[data-bg-stuck]')).toHaveTextContent('can never finish');
    expect(screen.getByTestId('background-work').querySelector('[data-bg-job="ok"] [data-bg-stuck-label]')).toBeNull();
    await user.click(row.querySelector('[data-bg-stuck-stop]') as HTMLElement);
    expect(client.calls.find((c) => c.method === 'session.stopTask')).toBeUndefined();
    expect(within(row).getByText(/Stop Waiting on release watch\? It has been running 7 h/)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Stop' }).className).toContain('bg-error');
    expect(row).toHaveAttribute('data-bg-long');
    await user.click(within(row).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.stopTask')?.params).toMatchObject({ taskId: 'loop' }));
  });
});
