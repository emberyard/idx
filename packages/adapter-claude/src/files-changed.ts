import type { FileChange } from '@idx/protocol/driver';
import { isObj } from './mapper.js';

export const FILE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
export const isFileTool = (name: string): boolean => FILE_TOOLS.has(name);

export const lineCount = (v: unknown): number =>
  typeof v === 'string' && v.length > 0 ? v.split('\n').length - (v.endsWith('\n') ? 1 : 0) : 0;

function patchCounts(result: unknown): { add: number; del: number } | undefined {
  if (!isObj(result)) return undefined;
  const patch = result.structuredPatch;
  if (result.type === 'create' && typeof result.content === 'string' && Array.isArray(patch) && patch.length === 0) {
    return { add: lineCount(result.content), del: 0 };
  }
  if (!Array.isArray(patch) || patch.length === 0) return undefined;
  let add = 0;
  let del = 0;
  for (const hunk of patch) {
    const lines = isObj(hunk) ? hunk.lines : undefined;
    if (!Array.isArray(lines)) continue;
    for (const line of lines) {
      if (typeof line !== 'string') continue;
      if (line.startsWith('+')) add += 1;
      else if (line.startsWith('-')) del += 1;
    }
  }
  return { add, del };
}

export function changeFor(name: string, input: unknown, toolUseResult: unknown): FileChange | undefined {
  const inp = isObj(input) ? input : {};
  const path = typeof inp.file_path === 'string' ? inp.file_path : typeof inp.notebook_path === 'string' ? inp.notebook_path : undefined;
  if (path === undefined) return undefined;
  const counted = patchCounts(toolUseResult);
  if (counted) return { path, ...counted };
  switch (name) {
    case 'Write': return { path, add: lineCount(inp.content), del: 0 };
    case 'Edit': return { path, add: lineCount(inp.new_string), del: lineCount(inp.old_string) };
    case 'NotebookEdit': return { path, add: lineCount(inp.new_source), del: 0 };
    default: return { path, add: 0, del: 0 };
  }
}

export function aggregate(changes: FileChange[]): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const c of changes) {
    const prev = byPath.get(c.path);
    byPath.set(c.path, prev ? { path: c.path, add: prev.add + c.add, del: prev.del + c.del } : { ...c });
  }
  return [...byPath.values()];
}
