import { describe, expect, it } from 'vitest';
import { aggregate, changeFor, isFileTool, lineCount } from '../src/files-changed.js';

describe('files changed', () => {
  it('recognises file tools', () => {
    expect(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'].every(isFileTool)).toBe(true);
    expect(isFileTool('Bash')).toBe(false);
  });
  it('counts lines', () => {
    expect(lineCount('a\nb')).toBe(2);
    expect(lineCount('a\nb\n')).toBe(2);
    expect(lineCount('')).toBe(0);
    expect(lineCount(undefined)).toBe(0);
  });
  it('prefers structuredPatch counts from tool_use_result', () => {
    const r = { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: [' ctx', '-a', '+b', '+c'] }] };
    expect(changeFor('Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b\nc' }, r)).toEqual({ path: '/p/a.ts', add: 2, del: 1 });
  });
  it('counts a created file from its content', () => {
    expect(changeFor('Write', { file_path: '/p/new.ts', content: 'x\ny\nz\n' }, { type: 'create', content: 'x\ny\nz\n', structuredPatch: [] })).toEqual({ path: '/p/new.ts', add: 3, del: 0 });
  });
  it('falls back to input strings when no result is available', () => {
    expect(changeFor('Edit', { file_path: '/p/a.ts', old_string: 'a\nb', new_string: 'c' }, undefined)).toEqual({ path: '/p/a.ts', add: 1, del: 2 });
    expect(changeFor('NotebookEdit', { notebook_path: '/p/n.ipynb', new_source: 'print(1)' }, undefined)).toEqual({ path: '/p/n.ipynb', add: 1, del: 0 });
    expect(changeFor('MultiEdit', { file_path: '/p/m.ts' }, undefined)).toEqual({ path: '/p/m.ts', add: 0, del: 0 });
  });
  it('returns undefined without a path', () => {
    expect(changeFor('Edit', {}, undefined)).toBeUndefined();
  });
  it('aggregates per path in first-seen order', () => {
    expect(aggregate([{ path: 'a', add: 1, del: 0 }, { path: 'b', add: 2, del: 2 }, { path: 'a', add: 3, del: 1 }]))
      .toEqual([{ path: 'a', add: 4, del: 1 }, { path: 'b', add: 2, del: 2 }]);
  });
});
