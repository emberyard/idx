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
    expect(workCounts(entries, false)).toEqual({ steps: 6, failed: 1, files: 3 });
  });
  it('a call that never ran (tool_use_error) is not a failure; a running call is not either', () => {
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: '<tool_use_error>nope</tool_use_error>', isError: true }, false)).toBe(false);
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: null, isError: false }, true)).toBe(false);
    expect(isFailedCall({ id: 't', name: 'Bash', input: {}, output: 'boom', isError: true }, true)).toBe(true);
  });
  it('an empty list says nothing', () => {
    expect(workCounts([], false)).toEqual({ steps: 0, failed: 0, files: 0 });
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
