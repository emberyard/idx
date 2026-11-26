import { DETAILS } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { Transcript } from '../chat/Transcript';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DetailsView } from './DetailsView';
import { detailsMemory } from './detailsMemory';

const lines = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
const use = (id: string, name: string, input: Record<string, unknown>): Part => ({ type: 'tool_use', id, name, input });
const res = (id: string, output: string, isError = false): Part => ({ type: 'tool_result', id, output, isError });
const failingRun = `Exit code 1\n${lines(183, (i) => (i === 40 ? 'FAIL src/sync.test.ts > retries once' : i === 41 ? 'Error: expected 3' : i >= 42 && i < 48 ? `    at run (/a/b${i}.js:${i}:1)` : `  PASS case ${i}`))}`;

const turn = (): Message[] => [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('run the tests')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', parts: [use('t_bash', 'Bash', { command: 'pnpm test' }), use('t_short', 'Bash', { command: 'echo hi' }), use('t_edit', 'Edit', { file_path: '/Users/r/site/src/a.ts', old_string: 'one', new_string: 'two' }), use('t_plan', 'ExitPlanMode', { plan: '## Plan\n\n1. Fix the retry\n2. Add a test' }), use('t_todo', 'TodoWrite', { todos: [{ content: 'Fix retry', status: 'completed' }, { content: 'Add test', status: 'in_progress' }] })], ts: 2 }),
  makeMessage({ id: 'r1', role: 'tool', parts: [res('t_bash', failingRun, true), res('t_short', 'hi'), res('t_edit', 'ok'), res('t_plan', 'approved'), res('t_todo', 'ok')], ts: 10 }),
];
const state = (messages: Message[], extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  ...extra,
});
const chip = (kind: string, id: string) => document.querySelector(`[data-detail-chip="${kind}:${id}"]`) as HTMLElement | null;

beforeEach(() => { usePrefs.getState().update({ detailLevel: 'everything' }); });

describe('ticket 261: a long output is a chip, not an unbounded Show more', () => {
  it('a failed 183-line run shows the preview, then one chip with the line count, exit code and first failing line; a short result stays plain', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    const step = document.querySelector('[data-tool-step="Bash"]') as HTMLElement;
    expect(within(step).queryByRole('button', { name: /Show \d+ more line/ })).toBeNull();
    const c = within(step).getByRole('button', { name: DETAILS.copy.openOutput });
    expect(c.closest('[data-output-chip]')).not.toBeNull();
    expect(step.querySelector('[data-output-chip]')).toHaveTextContent('183 lines · exit 1');
    expect(within(step).getByTestId('output-chip-failing')).toHaveTextContent('FAIL src/sync.test.ts > retries once');
    const short = document.querySelectorAll('[data-tool-step="Bash"]')[1] as HTMLElement;
    expect(short.querySelector('[data-detail-chip]')).toBeNull();
  });
  it('nothing opens by itself; a click opens the output in Details and a second click closes it', async () => {
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    expect(store.getState().rightPanel.open).toBe(false);
    expect(detailsMemory.tabs('s1')).toEqual([]);
    const inStep = () => document.querySelector('[data-output-chip] [data-detail-chip]') as HTMLElement;
    await user.click(inStep());
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'output', id: 't_bash' });
    await user.click(inStep());
    expect(detailsMemory.tabs('s1')).toEqual([]);
  });
});

describe('ticket 261: the output viewer', () => {
  const open = () => { detailsMemory.open('s1', { kind: 'output', id: 't_bash' }); return renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) }); };
  it('shows the command, the first failing line, numbered lines and the stack frames folded into one row', () => {
    open();
    const v = screen.getByTestId('output-view');
    expect(within(v).getByTestId('output-summary')).toHaveTextContent('pnpm test');
    expect(within(v).getByTestId('output-failing')).toHaveTextContent('FAIL src/sync.test.ts > retries once');
    expect(within(v).getByTestId('item-title')).toHaveTextContent('Bash');
    expect(v.querySelector('[data-line="41"]')).toHaveTextContent('FAIL src/sync.test.ts');
    const frames = v.querySelector('[data-frames]') as HTMLElement;
    expect(frames).toHaveTextContent('Show 6 stack frames');
    expect(v.querySelector('[data-line="44"]')).toBeNull();
  });
  it('opens the folded frames on demand', async () => {
    const { user } = open();
    await user.click(document.querySelector('[data-frames]')!);
    expect(document.querySelector('[data-line="44"]')).not.toBeNull();
  });
  it('search keeps matching lines (any case) and says how many; clearing brings everything back', async () => {
    const { user } = open();
    await user.type(screen.getByRole('textbox', { name: DETAILS.copy.search }), 'case 7');
    expect(screen.getByTestId('output-matches')).toHaveTextContent('11 of 183 lines');
    expect(document.querySelectorAll('[data-testid=output-lines] [data-line]')).toHaveLength(11);
    expect(document.querySelectorAll('mark').length).toBeGreaterThan(0);
    await user.clear(screen.getByRole('textbox', { name: DETAILS.copy.search }));
    expect(screen.queryByTestId('output-matches')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: DETAILS.copy.search }), 'nothing like this');
    expect(screen.getByTestId('output-matches')).toHaveTextContent(DETAILS.copy.noMatches);
  });
  it('Errors only keeps the failing line and the frames under it', async () => {
    const { user } = open();
    await user.click(screen.getByRole('checkbox', { name: DETAILS.copy.errorsOnly }));
    expect(screen.getByTestId('output-matches')).toHaveTextContent('8 of 183 lines');
    expect(document.querySelector('[data-line="42"]')).not.toBeNull();
    expect(document.querySelector('[data-line="10"]')).toBeNull();
  });
  it('a huge log shows 2,000 lines at a time', async () => {
    const big = [makeMessage({ id: 'u', role: 'user', parts: [textPart('go')], ts: 1 }), makeMessage({ id: 'a', role: 'assistant', parts: [use('t_big', 'Bash', { command: 'seq 5000' })], ts: 2 }), makeMessage({ id: 'r', role: 'tool', parts: [res('t_big', lines(5000, (i) => `n${i}`))], ts: 3 })];
    detailsMemory.open('s1', { kind: 'output', id: 't_big' });
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(big, { rightPanel: { open: true, tab: 'details' } }) });
    expect(document.querySelectorAll('[data-testid=output-lines] [data-line]')).toHaveLength(DETAILS.outputPageLines);
    await user.click(screen.getByRole('button', { name: /Show 2,000 more lines/ }));
    expect(document.querySelectorAll('[data-testid=output-lines] [data-line]')).toHaveLength(DETAILS.outputPageLines * 2);
  });
  it('Copy output copies the text without the exit-code line; Save a copy goes to the native save dialog with a useful file name', async () => {
    const save = getPreloadMock().saveTextFile as unknown as { mockResolvedValue(v: unknown): void; mock: { calls: unknown[][] } };
    save.mockResolvedValue({ ok: true, path: '/tmp/out.txt' });
    const { user } = open();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: DETAILS.copy.copyOutput }));
    await waitFor(() => expect(write).toHaveBeenCalled());
    expect((write.mock.calls[0] as unknown as [string])[0]).not.toMatch(/^Exit code/);
    await user.click(screen.getByRole('button', { name: DETAILS.copy.saveCopy }));
    await waitFor(() => expect(save.mock.calls.at(-1)?.[0]).toBe('bash-pnpm-test.txt'));
  });
  it('a running call says so; wrap can be turned off', async () => {
    const running = [makeMessage({ id: 'u', role: 'user', parts: [textPart('go')], ts: 1 }), makeMessage({ id: 'a', role: 'assistant', parts: [use('t_run', 'Bash', { command: 'sleep 9' })], ts: 2 })];
    detailsMemory.open('s1', { kind: 'output', id: 't_run' });
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(running, { rightPanel: { open: true, tab: 'details' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) } }) });
    expect(screen.getByTestId('output-view')).toHaveAttribute('data-status', 'running');
    expect(screen.getByText(DETAILS.copy.running)).toBeInTheDocument();
    const wrap = screen.getByRole('button', { name: DETAILS.copy.wrap });
    expect(wrap).toHaveAttribute('aria-pressed', 'true');
    await user.click(wrap);
    expect(wrap).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('ticket 262: changes, plan and to-do in Details', () => {
  it('an Edit, the plan and the to-do list each carry an Open button; a one-line result does not', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    expect(chip('diff', 't_edit')).not.toBeNull();
    expect(chip('plan', 't_plan')).not.toBeNull();
    expect(chip('todos', DETAILS.todosLatestId)).not.toBeNull();
  });
  it('the Edit opens as a diff with +N −M and file actions', async () => {
    const { user } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /></>, { state: state(turn()) });
    await user.click(chip('diff', 't_edit')!);
    const v = await screen.findByTestId('diff-view');
    expect(within(v).getByTestId('item-title')).toHaveTextContent('src/a.ts');
    expect(v.querySelector('[data-counts]')).toHaveTextContent('+1');
    expect(within(v).getByRole('button', { name: new RegExp(DETAILS.copy.diff.openEditor) })).toBeInTheDocument();
  });
  it('the plan opens as a document with its decision; an unanswered one says it is waiting', async () => {
    detailsMemory.open('s1', { kind: 'plan', id: 't_plan' });
    const first = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    const v = screen.getByTestId('plan-view');
    expect(within(v).getByTestId('plan-body')).toHaveTextContent('Fix the retry');
    expect(v.querySelector('[data-plan-status]')).toHaveAttribute('data-plan-status', 'approved');
    expect(v).toHaveTextContent('2 steps');
    first.unmount();
    const waiting = turn().filter((m) => m.id !== 'r1');
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(waiting, { rightPanel: { open: true, tab: 'details' } }) });
    expect(screen.getByTestId('plan-view').querySelector('[data-plan-status]')).toHaveAttribute('data-plan-status', 'waiting');
  });
  it('the to-do item is the chat checklist, live: it updates in place when the agent ticks one off', () => {
    detailsMemory.open('s1', { kind: 'todos', id: DETAILS.todosLatestId });
    const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    const v = screen.getByTestId('todos-view');
    expect(v).toHaveTextContent('1 of 2 done');
    act(() => {
      store.setState((s) => ({ messages: { ...s.messages, s1: [...s.messages.s1!, makeMessage({ id: 'a9', sessionId: 's1', role: 'assistant', parts: [use('t_todo2', 'TodoWrite', { todos: [{ content: 'Fix retry', status: 'completed' }, { content: 'Add test', status: 'completed' }] })], ts: 30 })] } }));
    });
    expect(screen.getByTestId('todos-view')).toHaveTextContent('2 of 2 done');
  });
  // ticket 1338: [ and ] move along the open tabs; each tab is named once, in its tab.
  it('[ and ] step through the open tabs', async () => {
    const two = turn();
    two.push(makeMessage({ id: 'a2', role: 'assistant', parts: [use('t_edit2', 'Edit', { file_path: '/Users/r/site/src/b.ts', old_string: 'x', new_string: 'y' })], ts: 20 }), makeMessage({ id: 'r2', role: 'tool', parts: [res('t_edit2', 'ok')], ts: 21 }));
    detailsMemory.open('s1', { kind: 'diff', id: 't_edit2' });
    detailsMemory.open('s1', { kind: 'diff', id: 't_edit' });
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(two, { rightPanel: { open: true, tab: 'details' } }) });
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    await user.keyboard(']');
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'diff', id: 't_edit2' });
  });
});

describe('the O key moves focus to the header of the item it opened', () => {
  it('with another item already in front, focus lands on the new tab and stays there (not on the old tab, not the message box)', async () => {
    detailsMemory.open('s1', { kind: 'output', id: 't_bash' });
    const { user } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /><textarea aria-label="Message" /></>, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    chip('diff', 't_edit')!.focus();
    await user.keyboard('o');
    await waitFor(() => expect(detailsMemory.get('s1').active).toEqual({ kind: 'diff', id: 't_edit' }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-tab-id', 'diff:t_edit'));
    await new Promise((r) => setTimeout(r, 100)); // a few frames: nothing takes it back
    expect(document.activeElement).toHaveAttribute('data-details-header');
    expect(document.activeElement).toHaveAttribute('data-tab-id', 'diff:t_edit');
  });
});

describe('ticket 944: a markdown result opens formatted in Details', () => {
  it('a WebFetch page reads as a table; Show plain text gives the searchable lines', async () => {
    const page = `**Google Search grounding:** per request.\n\n| Model ID | Standard input (per 1M) |\n|---|---|\n${lines(30, (i) => `| model-${i} | $${i}.00 |`)}`;
    const web = [makeMessage({ id: 'u', role: 'user', parts: [textPart('prices?')], ts: 1 }), makeMessage({ id: 'a', role: 'assistant', parts: [use('t_web', 'WebFetch', { url: 'https://example.com/pricing', prompt: 'prices' })], ts: 2 }), makeMessage({ id: 'r', role: 'tool', parts: [res('t_web', page)], ts: 3 })];
    detailsMemory.open('s1', { kind: 'output', id: 't_web' });
    const { user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(web, { rightPanel: { open: true, tab: 'details' } }) });
    await waitFor(() => expect(document.querySelector('[data-output-markdown] table')).not.toBeNull(), { timeout: 5000 });
    expect(document.querySelector('[data-testid=output-lines]')).toBeNull();
    await user.click(screen.getByRole('button', { name: DETAILS.copy.rawText }));
    expect(document.querySelector('[data-testid=output-lines]')).not.toBeNull();
  });
});
