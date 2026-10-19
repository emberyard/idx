import { SHELL_MODE } from '#config';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { foldMemory } from '../store/foldMemory';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { foldDefaultOpen, foldIdsOf } from './detailLevel';
import { allCalls } from '../details/itemKinds';
import { outputFacts, outputText } from '../details/outputFacts';
import { resolveItem } from '../details/useChatItems';
import { buildTimeline, shellCall, type ShellPart } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const part = (o: Partial<ShellPart> = {}): ShellPart => ({
  type: 'shell', command: 'git status', cwd: '/tmp/scratch', status: 'done', output: 'On branch main\nnothing to commit\n', exitCode: 0, startedAt: 1_000, endedAt: 2_200, durationMs: 1_200, context: 'pending', ...o,
});
const run = (id: string, p: Partial<ShellPart> = {}, ts = 10) => makeMessage({ id, sessionId: 's1', role: 'system', ts, parts: [part(p)] });
const state = (msgs: ReturnType<typeof makeMessage>[], extra = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, projects: { p1: makeProject({ id: 'p1', path: '/tmp/scratch' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) }, messages: { s1: msgs }, messagesLoad: { s1: ready }, ...extra,
});
const row = () => screen.getByTestId('shell-run');

describe('ticket 357: a ! run in the timeline', () => {
  it('is its own row where it happened and never splits a turn', () => {
    const msgs = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hello')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('hi there')], ts: 2 }),
      run('shell:1', {}, 3),
      makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('what do you make of it?')], ts: 4 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('looks clean')], ts: 5 }),
    ];
    expect(buildTimeline(msgs, false).map((i) => i.kind)).toEqual(['user', 'text', 'shell', 'user', 'text']);
    // Run in the middle of a turn: the turn's later messages stay in the turn.
    const mid = [msgs[0]!, run('shell:2', {}, 2), makeMessage({ id: 'a3', sessionId: 's1', role: 'assistant', parts: [textPart('answer')], ts: 3 })];
    expect(buildTimeline(mid, false).filter((i) => i.kind !== 'shell').map((i) => i.kind)).toEqual(['user', 'text']);
  });
  it('is read by Details as a Bash step: Exit code on a failed run, the text so far on a running one, a long output earns the output chip', () => {
    const failed = shellCall('shell:f', part({ status: 'failed', exitCode: 2, output: 'FAIL src/a.test.ts\n' }));
    expect(failed).toMatchObject({ name: 'Bash', input: { command: 'git status' }, isError: true, output: 'Exit code 2\nFAIL src/a.test.ts\n' });
    expect(outputFacts(failed)).toMatchObject({ exit: 2, failed: true });
    const running = shellCall('shell:r', part({ status: 'running', output: 'building…\n', endedAt: undefined, durationMs: undefined }));
    expect(running.output).toBeNull();
    expect(outputText(running)).toBe('building…\n');
    const long = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
    const msgs = [run('shell:l', { output: long })];
    const items = buildTimeline(msgs, false);
    expect(allCalls(items).map((c) => c.call.id)).toEqual(['shell:l']);
    expect(resolveItem(items, { kind: 'output', id: 'shell:l' })).toMatchObject({ kind: 'output', live: false });
    expect(foldIdsOf(items)).toEqual(['shell:l']);
  });
  it('the Detail level: Summary closes a finished run, a failed one is open everywhere', () => {
    expect(foldDefaultOpen('shell', 'normal')).toBe(true);
    expect(foldDefaultOpen('shell', 'everything')).toBe(true);
    expect(foldDefaultOpen('shell', 'summary')).toBe(false);
    expect(foldDefaultOpen('shell', 'summary', { failed: true })).toBe(true);
  });
});

describe('ticket 357: the You ran row', () => {
  it('a finished run: title, command, output, Done and how long, where it ran, and that the agent reads it with the next message', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:1')]) });
    expect(row()).toHaveAttribute('data-status', 'done');
    expect(within(row()).getByText(SHELL_MODE.copy.rowTitle)).toBeInTheDocument();
    expect(within(row()).getByText('git status')).toBeInTheDocument();
    expect(row()).toHaveTextContent('nothing to commit');
    expect(row().querySelector('[data-shell-state]')).toHaveTextContent('Done');
    expect(row().querySelector('[data-elapsed]')).toHaveTextContent('1.2s');
    expect(row().querySelector('[data-shell-facts]')).toHaveTextContent(SHELL_MODE.copy.contextPending);
    expect(screen.queryByTestId('shell-stop')).toBeNull();
  });
  it('once sent the row says the agent has read it; Gemini says it cannot', () => {
    const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:1', { context: 'sent' })]) });
    expect(row().querySelector('[data-shell-facts]')).toHaveTextContent(SHELL_MODE.copy.contextSent);
    unmount();
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:2', { context: 'unsupported' })]) });
    expect(row().querySelector('[data-shell-context=unsupported]')).toHaveTextContent(SHELL_MODE.copy.contextUnsupported);
  });
  it('a running command shows its output so far, a Stop button that stops it, and no Details chip yet', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:3', { status: 'running', output: 'compiling…\n', exitCode: undefined, endedAt: undefined, durationMs: undefined })]) });
    expect(row()).toHaveAttribute('data-status', 'running');
    expect(row().querySelector('[data-live]')).toHaveTextContent('compiling…');
    await user.click(screen.getByTestId('shell-stop'));
    expect(client.calls.find((c) => c.method === 'session.stopShell')?.params).toEqual({ sessionId: 's1', messageId: 'shell:3' });
    expect(screen.queryByRole('button', { name: 'Open full output' })).toBeNull();
  });
  it('a failed run reads Exit N in the error colour and is open even at Summary; Stopped says so', () => {
    act(() => usePrefs.getState().update({ detailLevel: 'summary' }));
    try {
      const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:4', { status: 'failed', exitCode: 2, output: 'boom\n' })]) });
      expect(row().querySelector('[data-shell-state]')).toHaveTextContent('Exit 2');
      expect(row()).toHaveTextContent('boom');
      unmount();
      renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:5', { status: 'stopped', exitCode: null })]) });
      expect(row().querySelector('[data-shell-state]')).toHaveTextContent('Stopped');
      expect(row().querySelector('button[aria-expanded]')).toHaveAttribute('aria-expanded', 'false'); // Summary: header only
    } finally { act(() => usePrefs.getState().update({ detailLevel: 'normal' })); }
  });
  it('a long output keeps a short preview and the Details chip; a cut middle says so; an empty output says so', () => {
    const long = Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\n');
    const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:6', { output: long, omittedChars: 4321 })]) });
    expect(screen.getAllByRole('button', { name: 'Open full output' }).length).toBeGreaterThan(0);
    expect(row().querySelector('[data-shell-cut]')).toHaveTextContent('4,321 characters');
    unmount();
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:7', { output: '' })]) });
    expect(row().querySelector('[data-shell-empty]')).toHaveTextContent(SHELL_MODE.copy.noOutput);
  });
  it('a multi-line script shows its first line in the header and the whole script inside', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:8', { command: 'cd src\nls -la' })]) });
    expect(row().querySelector('[data-shell-command]')).toHaveTextContent('cd src …');
    expect(row().querySelector('[data-shell-script]')).toHaveTextContent('ls -la');
  });
  it('folds by the person are remembered per chat (the fold id is the message id)', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([run('shell:9')]) });
    const header = row().querySelector('button[aria-expanded]')!;
    expect(header).toHaveAttribute('aria-expanded', 'true');
    await user.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(foldMemory.get('s1', 'shell:9')).toBe(false);
  });
});
