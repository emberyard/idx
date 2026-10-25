import { END_OF_TURN, resolveEndOfTurnLimits } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Part } from '../host/rpc';
import { makeMessage, makeProject, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { buildTimeline, type ToolCall, type WorkEntry } from './timeline';
import { TurnSummaryCard } from './TurnSummaryCard';
import { summariseTurn, summaryDue } from './turnSummary';

const call = (o: Partial<ToolCall> & Pick<ToolCall, 'id' | 'name'>): WorkEntry => ({ kind: 'tool', call: { input: {}, output: 'ok', isError: false, ...o } });
const files = (list: Array<[string, number, number]>) => ({ messageId: 'a9', diff: true, files: list.map(([path, add, del]) => ({ path, add, del })) });
const none = { entries: [] as WorkEntry[], files: null, tasks: [], durationMs: null };

/* Turns shaped like what each driver hands the renderer: Claude's Bash/Edit with the SDK's task events, Gemini's ACP titles with raw input,
   Grok and Cursor over ACP (a failed terminal call carries the tool's own text; Cursor reports no usage, files only when it sent a diff). */
describe('summariseTurn: real-looking turns from several CLIs', () => {
  it('Claude: a failing test run fixed on retry, a dev server left running, three edited files', () => {
    const s = summariseTurn({
      entries: [
        call({ id: 'b1', name: 'Bash', input: { command: 'pnpm test', description: 'Run the unit tests' }, output: 'FAIL src/greet.test.ts\nError: expected "hi" to be "hello"\nExit code 1', isError: true }),
        call({ id: 'e1', name: 'Edit', input: { file_path: '/p/src/greet.ts' } }),
        call({ id: 'b2', name: 'Bash', input: { command: 'pnpm test', description: 'Run the unit tests' }, output: '12 passed' }),
        call({ id: 'b3', name: 'Bash', input: { command: 'pnpm dev', description: 'Start the dev server', run_in_background: true }, output: 'Command running in background' }),
      ],
      files: files([['/p/src/greet.ts', 4, 1], ['/p/src/greet.test.ts', 6, 0], ['/p/README.md', 2, 0]]),
      tasks: [{ type: 'task', taskId: 'k1', toolUseId: 'b3', taskType: 'local_bash', description: 'pnpm dev', status: 'running', background: true, startedAt: 1 }],
      durationMs: 190_000,
    })!;
    expect(s.files).toMatchObject({ count: 3, add: 12, del: 1 });
    expect(s.fixed.map((p) => p.label)).toEqual(['Run the unit tests']);
    expect(s.fixed[0]!.reason).toMatch(/Exit code 1|expected "hi"/);
    expect(s.failed).toEqual([]);
    expect(s.running).toEqual([{ id: 'k1', title: 'Start the dev server' }]);
    expect(s.steps).toBe(4);
  });

  it('Gemini (ACP): a failed shell call nothing retried is listed as failed, with its own error line', () => {
    const s = summariseTurn({
      ...none,
      entries: [
        call({ id: 'g1', name: 'WriteFile', input: { file_path: '/p/a.txt' } }),
        call({ id: 'g2', name: 'run_shell_command', input: { command: 'npm run build' }, output: 'sh: tsc: command not found', isError: true }),
      ],
      files: files([['/p/a.txt', 1, 0]]),
      durationMs: 45_000,
    })!;
    expect(s.failed).toHaveLength(1);
    expect(s.failed[0]).toMatchObject({ label: 'run_shell_command npm run build', reason: 'sh: tsc: command not found' });
    expect(s.fixed).toEqual([]);
    expect(s.running).toEqual([]);
  });

  it('Grok (ACP): a turn that only edited files has the files part and nothing else', () => {
    const s = summariseTurn({ ...none, entries: [call({ id: 'x1', name: 'Edit file', input: {} })], files: files([['/p/a.txt', 1, 0]]), durationMs: 5000 })!;
    expect(s.files).toMatchObject({ count: 1, add: 1, del: 0 });
    expect(s.fixed).toEqual([]);
    expect(s.failed).toEqual([]);
    expect(s.running).toEqual([]);
  });

  it('Cursor (ACP, no diff report): only failures are known; no file part is invented from tool names', () => {
    const s = summariseTurn({
      ...none,
      entries: [call({ id: 'c1', name: 'Edit', input: { path: '/p/x.ts' } }), call({ id: 'c2', name: 'Terminal', input: {}, output: 'lint failed: 3 errors', isError: true })],
      durationMs: 70_000,
    })!;
    expect(s.files).toBeNull();
    expect(s.failed.map((p) => p.reason)).toEqual(['lint failed: 3 errors']);
  });

  it('nothing reported means no summary at all', () => {
    expect(summariseTurn({ ...none, entries: [call({ id: 'r1', name: 'Read', input: { file_path: '/p/a' } })], durationMs: 300_000 })).toBeNull();
  });

  it('a call the user stopped, a permission they denied and a call that never ran are not failures', () => {
    const s = summariseTurn({
      ...none,
      entries: [
        call({ id: 'u1', name: 'Bash', input: { command: 'sleep 99' }, output: '[Request interrupted by user for tool use]', isError: true }),
        call({ id: 'u2', name: 'Bash', input: { command: 'x' }, output: '<tool_use_error>InputValidationError: bad</tool_use_error>', isError: true }),
      ],
    });
    expect(s).toBeNull();
  });

  it('the same step failing twice is one line; a step that failed again after passing is not fixed', () => {
    const run = (id: string, bad: boolean) => call({ id, name: 'Bash', input: { command: 'pnpm lint' }, output: bad ? 'Error: lint' : 'ok', isError: bad });
    expect(summariseTurn({ ...none, entries: [run('1', true), run('2', true), run('3', false)] })!.fixed).toHaveLength(1);
    expect(summariseTurn({ ...none, entries: [run('1', false), run('2', true)] })!.failed).toHaveLength(1);
  });

  it('a finished task is not listed as running', () => {
    const task = { type: 'task' as const, taskId: 'k', toolUseId: 'b', taskType: 'local_bash', description: 'x', status: 'completed' as const, background: true, startedAt: 1 };
    expect(summariseTurn({ ...none, entries: [call({ id: 'b', name: 'Bash', output: 'e', isError: true })], tasks: [task] })!.running).toEqual([]);
  });
});

describe('threshold (END_OF_TURN)', () => {
  const s = { files: null, fixed: [], failed: [], running: [], steps: 3, durationMs: 60_000 };
  it('defaults: 2 minutes or 12 steps', () => {
    const lim = resolveEndOfTurnLimits(null, null);
    expect(lim).toEqual({ minDurationMs: END_OF_TURN.minSeconds * 1000, minSteps: END_OF_TURN.minSteps });
    expect(summaryDue(s, lim)).toBe(false);
    expect(summaryDue({ ...s, durationMs: 120_000 }, lim)).toBe(true);
    expect(summaryDue({ ...s, steps: 12 }, lim)).toBe(true);
    expect(summaryDue({ ...s, durationMs: null }, lim)).toBe(false);
  });
  it('Settings values apply; a bad value falls back to the default; 0 and 0 mean every turn', () => {
    expect(resolveEndOfTurnLimits(30, 5)).toEqual({ minDurationMs: 30_000, minSteps: 5 });
    expect(resolveEndOfTurnLimits(-1, 1.5)).toEqual(resolveEndOfTurnLimits(null, null));
    expect(summaryDue({ ...s, durationMs: null, steps: 1 }, resolveEndOfTurnLimits(0, 0))).toBe(true);
  });
});

describe('buildTimeline: the summary item', () => {
  const tool = (id: string, command: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command } });
  const out = (id: string, output: string, isError: boolean): Part => ({ type: 'tool_result', id, output, isError });
  const turn = (durationMs: number) => [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('fix it')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1', 'pnpm test')], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [out('t1', 'Error: boom', true)], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('It still fails.'), { type: 'worked', durationMs, toolCount: 1 }, { type: 'files_changed', files: [{ path: '/p/a.ts', add: 2, del: 1 }] }], ts: 4 }),
  ];
  const kinds = (m: ReturnType<typeof turn>, limits?: { minDurationMs: number; minSteps: number }) => buildTimeline(m, false, limits).map((i) => i.kind);
  it('is last in a long finished turn, and absent without limits, below them, or while the turn is live', () => {
    const long = resolveEndOfTurnLimits(null, null);
    expect(kinds(turn(200_000), long)).toEqual(['user', 'work', 'text', 'files', 'summary']);
    expect(kinds(turn(200_000))).toEqual(['user', 'work', 'text', 'files']);
    expect(kinds(turn(10_000), long)).toEqual(['user', 'work', 'text', 'files']);
    expect(buildTimeline(turn(200_000), true, long).map((i) => i.kind)).not.toContain('summary');
  });
  it('a different threshold rebuilds the same turn (the memo is keyed on it)', () => {
    const m = turn(10_000);
    expect(kinds(m, resolveEndOfTurnLimits(null, null))).not.toContain('summary');
    expect(kinds(m, resolveEndOfTurnLimits(5, null))).toContain('summary');
  });
});

describe('TurnSummaryCard', () => {
  const project = makeProject({ id: 'p1', path: '/p' });
  const state = { activeProjectId: 'p1', projects: { p1: project } };
  const summary = summariseTurn({
    entries: [
      call({ id: 'b1', name: 'Bash', input: { command: 'pnpm build' }, output: 'Error: no space left', isError: true }),
      call({ id: 'b2', name: 'Bash', input: { command: 'pnpm test' }, output: 'Error: x', isError: true }),
      call({ id: 'b3', name: 'Bash', input: { command: 'pnpm test' }, output: 'ok' }),
    ],
    files: files([['/p/a.ts', 1, 0], ['/p/b.ts', 1, 0], ['/p/c.ts', 1, 0], ['/p/d.ts', 1, 0], ['/p/e.ts', 1, 0], ['/p/f.ts', 3, 2]]),
    tasks: [{ type: 'task', taskId: 'k', toolUseId: 'zz', taskType: 'local_bash', description: 'tail -f log', status: 'running', background: true, startedAt: 1 }],
    durationMs: 200_000,
  })!;
  it('shows only the parts that have data, files capped with "and N more"', () => {
    renderWithIdx(<TurnSummaryCard sessionId="s1" id="m-summary" summary={summary} />, { state });
    const card = screen.getByRole('region', { name: END_OF_TURN.copy.title });
    expect(within(card).getByText(END_OF_TURN.copy.files(6))).toBeInTheDocument();
    expect(card.querySelectorAll('[data-summary-file]')).toHaveLength(END_OF_TURN.maxFiles);
    expect(within(card).getByText(END_OF_TURN.copy.filesMore(1))).toBeInTheDocument();
    expect(card.querySelector('[data-summary-part="failed"]')).toHaveTextContent('pnpm build');
    expect(card.querySelector('[data-summary-part="fixed"]')).toHaveTextContent('pnpm test');
    expect(card.querySelector('[data-running-job="k"]')).toHaveTextContent('tail -f log');
  });
  it('folds from its header', async () => {
    const { user } = renderWithIdx(<TurnSummaryCard sessionId="s1" id="m-summary" summary={summary} />, { state });
    await user.click(screen.getByRole('button', { name: END_OF_TURN.copy.title }));
    expect(document.querySelector('[data-summary-part]')).toBeNull();
  });
  it('leaves out parts with nothing to say', () => {
    const only = summariseTurn({ ...none, entries: [call({ id: 'g', name: 'Bash', input: { command: 'x' }, output: 'boom', isError: true })] })!;
    renderWithIdx(<TurnSummaryCard sessionId="s1" id="m2-summary" summary={only} />, { state });
    expect(document.querySelector('[data-summary-part="files"]')).toBeNull();
    expect(document.querySelector('[data-summary-part="running"]')).toBeNull();
    expect(document.querySelector('[data-summary-part="failed"]')).not.toBeNull();
  });
});
