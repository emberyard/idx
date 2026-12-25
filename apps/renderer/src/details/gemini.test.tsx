import { DETAILS, FILE_OPEN } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { Transcript } from '../chat/Transcript';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DetailsView } from './DetailsView';
import { WorkTab } from '../info/WorkTab';
import { detailsMemory } from './detailsMemory';

/** Messages shaped exactly as the Gemini adapter emits them over ACP (acp-map.ts presentTool / toolOutput / planAsTodos). */
const ROOT = '/Users/r/site';
const use = (id: string, name: string, input: Record<string, unknown>): Part => ({ type: 'tool_use', id, name, input });
const res = (id: string, output: string, isError = false): Part => ({ type: 'tool_result', id, output, isError });
const turn = (): Message[] => [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('plan and build')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [
    use('invoke_agent__invoke_agent_1_0', 'Agent', { title: 'codebase_investigator', subagent_type: 'codebase_investigator', description: 'codebase_investigator', prompt: '', kind: 'think' }),
    use('write_file__write_file_2_0', 'Write', { title: 'Writing to a.ts', file_path: `${ROOT}/src/a.ts`, content: 'export const a = 1\n', kind: 'edit' }),
    use('run_shell_command__run_shell_command_3_0', 'Bash', { title: 'pnpm test', command: 'pnpm test', kind: 'execute' }),
    use('exit_plan_mode__exit_plan_mode_4_0', 'ExitPlanMode', { title: 'Exit Plan Mode', plan: '# Plan\n1. one\n2. two', kind: 'switch_mode' }),
    use('gemini-plan:1', 'TodoWrite', { todos: [{ content: 'Write a.ts', activeForm: 'Write a.ts', status: 'completed' }, { content: 'Test', activeForm: 'Test', status: 'in_progress' }] }),
  ] }),
  makeMessage({ id: 'r1', role: 'tool', ts: 3, parts: [
    res('invoke_agent__invoke_agent_1_0', 'Done'),
    res('write_file__write_file_2_0', `${ROOT}/src/a.ts: +1 −0`),
    res('run_shell_command__run_shell_command_3_0', 'Done'),
    res('exit_plan_mode__exit_plan_mode_4_0', 'Done'),
    res('gemini-plan:1', ''),
  ] }),
];
const state = () => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: ROOT }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', status: 'idle', providerSessionId: 'gemini:x' }) },
  messages: { s1: turn().map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
const chip = (kind: string, id: string) => document.querySelector(`[data-detail-chip="${kind}:${id}"]`) as HTMLElement | null;
beforeEach(() => { usePrefs.getState().update({ detailLevel: 'everything', openPins: { file: 'details' } }); });

describe('ticket 269: a Gemini chat uses the same chips and Details as a Claude chat, with only what ACP sends', () => {
  it('the sub-agent is a row of the agents block with its name; its opened run shows no steps (none are sent) and says so', async () => {
    const { user } = renderWithIdx(<><Transcript sessionId="s1" /><WorkTab sessionId="s1" projectId="p1" /></>, { state: { ...state(), rightPanel: { open: false, tab: 'files' as const } } });
    const row = document.querySelector('[data-run-row="invoke_agent__invoke_agent_1_0"]') as HTMLElement;
    expect(row).toHaveAttribute('data-run-state', 'done');
    await user.click(row);
    const v = await waitFor(() => { const d = document.querySelector('[data-work-detail]'); if (!d) throw new Error('no detail'); return d as HTMLElement; });
    expect(row).toHaveTextContent('codebase_investigator');
    expect(v).toHaveTextContent('0 steps done'); // ACP sends no steps: the facts say so, and the tokens and time say Not reported
  });
  it('a written file opens as a change and as a file preview; the plan shows the text the adapter found; the checklist is the same To-do item', async () => {
    const client = createFakeHost({ 'files.read': () => ({ kind: 'text', text: 'export const a = 1\n' }) as never });
    const { user } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /></>, { state: { ...state(), rightPanel: { open: false, tab: 'files' as const } }, client });
    await user.click(chip('diff', 'write_file__write_file_2_0')!);
    const d = await screen.findByTestId('diff-view');
    expect(d.querySelector('[data-counts]')).toHaveTextContent('+1');
    await user.click(within(d).getByRole('button', { name: FILE_OPEN.copy.chipTitle('src/a.ts') }));
    expect(await screen.findByTestId('file-view')).toHaveAttribute('data-kind', 'code');
    await user.click(chip('plan', 'exit_plan_mode__exit_plan_mode_4_0')!);
    expect(await screen.findByTestId('plan-body')).toHaveTextContent('one');
    await user.click(chip('todos', DETAILS.todosLatestId)!);
    expect(await screen.findByTestId('todos-view')).toHaveTextContent('1 of 2 done');
    expect(detailsMemory.tabs('s1').length).toBeGreaterThan(0);
  });
  it('a shell step with no output sent (ACP sends none) gets no output chip: nothing is made up', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state() });
    expect(chip('output', 'run_shell_command__run_shell_command_3_0')).toBeNull();
    expect(document.querySelector('[data-tool-step="Bash"]')).not.toBeNull();
  });
});
