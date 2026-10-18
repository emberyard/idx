import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RailBody } from '../app/ApprovalsRail';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChecklistChip } from './ChatStatus';
import { chatChecklist } from './checklist';
import { toolSummary, toolTitle } from './toolSteps';

let n = 0;
const call = (name: string, input: unknown, result?: { output?: string; data?: unknown; isError?: boolean }, parent?: string): Message[] => {
  const id = `toolu_${++n}`;
  const out: Message[] = [makeMessage({ id: `a${n}`, role: 'assistant', parts: [{ type: 'tool_use', id, name, input } as Part], ts: n * 2, ...(parent ? { parentToolUseId: parent } : {}) })];
  if (result) out.push(makeMessage({ id: `tool:${id}`, role: 'tool', parts: [{ type: 'tool_result', id, output: result.output ?? '', isError: result.isError === true, ...(result.data === undefined ? {} : { data: result.data }) } as Part], ts: n * 2 + 1 }));
  return out;
};
const create = (id: string, subject: string, extra: Record<string, unknown> = {}) => call('TaskCreate', { subject, description: subject, ...extra }, { output: `Task #${id} created`, data: { task: { id, subject } } });
const items = (m: Message[]) => chatChecklist(m).items.map((i) => [i.id, i.text, i.status]);

describe('ticket 243: the agent checklist from its task tools', () => {
  it('TaskCreate adds, TaskUpdate moves it along (in_progress, completed, deleted), main thread only', () => {
    const m = [...create('1', 'Read the code'), ...create('2', 'Fix the bug'), ...create('3', 'Remove me'),
      ...call('TaskUpdate', { taskId: '1', status: 'completed' }, { output: 'ok', data: undefined }),
      ...call('TaskUpdate', { taskId: '2', status: 'in_progress', activeForm: 'Fixing the bug' }, { output: 'ok' }),
      ...call('TaskUpdate', { taskId: '3', status: 'deleted' }, { output: 'ok' }),
      ...create('9', 'A subagent item'), ...call('TaskCreate', { subject: 'inside' }, { output: 'Task #4 created' }, 'toolu_parent')];
    const list = chatChecklist(m);
    expect(items(m).slice(0, 2)).toEqual([['1', 'Read the code', 'completed'], ['2', 'Fix the bug', 'in_progress']]);
    expect(list.items.map((i) => i.id)).toEqual(['1', '2', '9']);
    expect(list.done).toBe(1);
    expect(list.current).toMatchObject({ id: '2', activeText: 'Fixing the bug' });
  });

  it('TaskList is the CLI\'s own truth and replaces ours; a creation without a result yet is not listed; a failed update is ignored', () => {
    const m = [...create('1', 'One'), ...call('TaskCreate', { subject: 'Not yet' }),
      ...call('TaskUpdate', { taskId: '1', status: 'completed' }, { output: 'no such task', isError: true }),
      ...call('TaskList', {}, { output: 'list', data: { tasks: [{ id: '1', subject: 'One', status: 'pending', blockedBy: [] }, { id: '5', subject: 'Five', status: 'in_progress', blockedBy: ['1'] }] } })];
    expect(items(m)).toEqual([['1', 'One', 'pending'], ['5', 'Five', 'in_progress']]);
    expect(chatChecklist(m).items[1]!.blockedBy).toEqual(['1']);
  });

  it('with no structured data the id comes from the text, then from the creation order', () => {
    const m = [...call('TaskCreate', { subject: 'A' }, { output: 'Created task #4' }), ...call('TaskCreate', { subject: 'B' }, { output: 'done' }), ...call('TaskUpdate', { taskId: '4', status: 'completed' }, { output: 'ok' })];
    expect(items(m)).toEqual([['4', 'A', 'completed'], ['2', 'B', 'pending']]);
  });

  it('TodoWrite (and Gemini\'s checklist step) replace the whole list, with cancelled and blocked kept', () => {
    const m = [...call('TodoWrite', { todos: [{ content: 'a', activeForm: 'Doing a', status: 'completed' }, { content: 'b', activeForm: 'Doing b', status: 'in_progress' }] }, { output: '' }),
      ...call('TodoWrite', { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'cancelled' }, { content: 'c', status: 'blocked' }] }, { output: '' })];
    expect(items(m)).toEqual([['1', 'a', 'completed'], ['2', 'b', 'cancelled'], ['3', 'c', 'blocked']]);
  });

  it('reads plainly in the thread', () => {
    expect(toolTitle('TaskCreate')).toBe('Add to checklist');
    expect(toolSummary('TaskCreate', { subject: 'Write tests' })).toBe('Write tests');
    expect(toolSummary('TaskUpdate', { taskId: '2', status: 'in_progress' })).toBe('started');
    expect(toolSummary('TaskUpdate', { taskId: '2', status: 'completed', subject: 'Write tests' })).toBe('Write tests · done');
  });
});

describe('ticket 243: the chip and the rail', () => {
  const state = (messages: Message[]) => ({ activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: messages } });
  const m = [...create('1', 'Read'), ...create('2', 'Fix'), ...call('TaskUpdate', { taskId: '1', status: 'completed' }, { output: 'ok' }), ...call('TaskUpdate', { taskId: '2', status: 'in_progress', activeForm: 'Fixing it' }, { output: 'ok' })];
  it('the chip shows how far along, names the item in hand, and its list says each status in words', async () => {
    const { user } = renderWithIdx(<ChecklistChip sessionId="s1" />, { state: state(m) });
    const chip = screen.getByTestId('checklist-chip');
    expect(chip).toHaveTextContent('To-do 1/2');
    expect(chip).toHaveAccessibleName(/Now: Fixing it/);
    await user.click(chip);
    const list = screen.getByRole('dialog', { name: 'Checklist of this chat' });
    expect(within(list).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Read (Done)', 'Fixing it (Working on it)']);
  });
  it('ticket 272: the list opens at full size, live, in Details (and the small list closes)', async () => {
    const { user, store } = renderWithIdx(<ChecklistChip sessionId="s1" />, { state: state(m) });
    await user.click(screen.getByTestId('checklist-chip'));
    await user.click(within(screen.getByRole('dialog', { name: 'Checklist of this chat' })).getByRole('button', { name: 'Open in Details' }));
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Checklist of this chat' })).toBeNull());
  });
  it('no chip until the agent makes a list', () => {
    renderWithIdx(<ChecklistChip sessionId="s1" />, { state: state([]) });
    expect(screen.queryByTestId('checklist-chip')).toBeNull();
  });
  it('the Needs-you rail names the item a working chat is on', () => {
    const s = state(m);
    renderWithIdx(<RailBody waiting={[]} working={[s.sessions.s1]} />, { state: s });
    expect(screen.getByRole('button', { name: /Show/ })).toHaveTextContent('Working · Fixing it (1/2)');
  });
});
