import { describe, expect, it } from 'vitest';
import type { ToolCall, WorkEntry } from './timeline';
import { isFailedCall, thinkingLabel, thinkingNotes, workCounts } from './workSummary';

const tool = (o: Partial<ToolCall>): WorkEntry => ({ kind: 'tool', call: { id: 't', name: 'Bash', input: {}, output: 'ok', isError: false, ...o } });

describe('workCounts: what a closed work row says is inside', () => {
  it('counts steps, failures and distinct edited files', () => {
    const entries: WorkEntry[] = [
      tool({ output: 'Exit code 1', isError: true }),
      tool({ name: 'Read', input: { file_path: '/a.ts' } }),
      tool({ name: 'Edit', input: { file_path: '/a.ts' } }),
      tool({ name: 'Edit', input: { file_path: '/a.ts' } }), // same file twice = one file
      tool({ name: 'Write', input: { file_path: '/b.ts' } }),
      tool({ name: 'NotebookEdit', input: { notebook_path: '/n.ipynb' } }),
      { kind: 'thinking', text: 'hm' }, { kind: 'note', text: 'a note' },
    ];
    expect(workCounts(entries, false)).toEqual({ steps: 6, failed: 1, fixed: 0, files: 3 });
  });
  it('a call that never ran (tool_use_error) is not a failure; a running call is not either', () => {
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: '<tool_use_error>nope</tool_use_error>', isError: true }, false)).toBe(false);
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: null, isError: false }, true)).toBe(false);
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: 'boom', isError: true }, true)).toBe(true);
  });
  it('a failure that a later identical step passed counts as fixed, not failed', () => {
    const run = (command: string, bad: boolean) => tool({ input: { command }, output: bad ? 'Exit code 1' : 'ok', isError: bad });
    expect(workCounts([run('pnpm test', true), run('pnpm test', false)], false)).toMatchObject({ failed: 0, fixed: 1 });
    expect(workCounts([run('pnpm test', true), run('pnpm build', false)], false)).toMatchObject({ failed: 1, fixed: 0 });
    expect(workCounts([run('pnpm test', true), run('pnpm test', false), run('pnpm lint', true)], false)).toMatchObject({ failed: 1, fixed: 1 });
  });
  it('a step the user stopped is not a failure', () => {
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: '[Request interrupted by user for tool use]', isError: true }, false)).toBe(false);
  });
  it('an empty list says nothing', () => {
    expect(workCounts([], false)).toEqual({ steps: 0, failed: 0, fixed: 0, files: 0 });
  });
});

describe('Thinking label: never bare', () => {
  it('counts the paragraphs as notes', () => {
    expect(thinkingNotes('one')).toBe(1);
    expect(thinkingNotes('one\n\ntwo\n  \nthree')).toBe(3);
    expect(thinkingLabel('one')).toBe('Thinking · 1 note');
    expect(thinkingLabel('one\n\ntwo')).toBe('Thinking · 2 notes');
  });
});

describe('the work line in verbs', () => {
  const t = (id: string, name: string, input: Record<string, unknown> = {}) => ({ kind: 'tool' as const, call: { id, name, input, output: 'ok', isError: false } });
  it('counts distinct files read and edited, commands, searches, pages and agents, in a fixed order', async () => {
    const { workVerbs, workVerbLine } = await import('./workSummary');
    const v = workVerbs([
      t('1', 'Read', { file_path: '/r/a.ts' }), t('2', 'Read', { file_path: '/r/a.ts' }), t('3', 'Read', { file_path: '/r/b.ts' }),
      t('4', 'Bash', { command: 'ls' }), t('5', 'Edit', { file_path: '/r/a.ts', old_string: 'a', new_string: 'b' }), t('6', 'Grep', { pattern: 'x' }),
      t('7', 'WebFetch', { url: 'https://example.com' }), t('8', 'Agent', { description: 'audit' }), t('9', 'mcp__x__y'),
    ]);
    expect(v).toMatchObject({ read: 2, ran: 1, edited: 1, searched: 1, web: 1, agents: 1, other: 1 });
    expect(workVerbLine(v)).toBe('Read 2 files · ran 1 command · edited 1 file · searched 1 time · looked up 1 page · started 1 agent · 1 other step');
  });
  it('a turn of only unknown tools says steps; the CLI count of changed files wins when larger', async () => {
    const { workVerbs, workVerbLine } = await import('./workSummary');
    expect(workVerbLine(workVerbs([t('1', 'mcp__x__y'), t('2', 'mcp__x__z')]))).toBe('2 steps');
    expect(workVerbLine({ ...workVerbs([t('1', 'Bash')]), changed: 3 })).toBe('Ran 1 command · changed 3 files');
  });
  it('adds up the lines the edits changed', async () => {
    const { editedLines } = await import('./workSummary');
    expect(editedLines([t('1', 'Edit', { file_path: '/r/a.ts', old_string: 'a\nb', new_string: 'a\nc\nd' }), t('2', 'Write', { file_path: '/r/n.ts', content: 'x\ny' })])).toEqual({ add: 4, del: 1 });
  });
});
