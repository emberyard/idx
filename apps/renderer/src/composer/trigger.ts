import { RENDERER } from '#config';
import type { FileNode } from '../host/rpc';
import { fuzzyScore } from '../lib/fuzzy';

export interface Trigger { kind: '@' | '/'; query: string; start: number; end: number }

export function detectTrigger(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const slash = /^\/([\w:-]*)$/.exec(before);
  if (slash) return { kind: '/', query: slash[1] ?? '', start: 0, end: caret };
  const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (at) {
    const q = at[1] ?? '';
    return { kind: '@', query: q, start: caret - q.length - 1, end: caret };
  }
  return null;
}

export function applyCompletion(text: string, t: Trigger, insert: string): { text: string; caret: number } {
  // A directory (`@src/`) keeps the picker going one level down: no trailing space.
  if (insert.endsWith('/')) return { text: `${text.slice(0, t.start)}${insert}${text.slice(t.end)}`, caret: t.start + insert.length };
  return { text: `${text.slice(0, t.start)}${insert} ${text.slice(t.end)}`, caret: t.start + insert.length + 1 };
}

export function flattenTree(nodes: readonly FileNode[]): string[] {
  return nodes.flatMap((n) => [n.path, ...(n.children ? flattenTree(n.children) : [])]);
}

/** Every entry (files and dirs) with its kind, depth-first; works for one level or a nested tree. */
export function flattenEntries(nodes: readonly FileNode[]): { path: string; kind: 'file' | 'dir' }[] {
  // Special files (kind 'other') can't be attached or read, so the @ picker leaves them out.
  return nodes.flatMap((n) => [
    ...(n.kind === 'other' ? [] : [{ path: n.path, kind: n.kind }]),
    ...(n.children ? flattenEntries(n.children) : []),
  ]);
}

export function rankStrings<T>(items: readonly T[], query: string, limit: number, key: (t: T) => string): T[] {
  return items
    .map((item) => ({ item, score: fuzzyScore(query, key(item)) }))
    .filter((x): x is { item: T; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
}

export function terminalCommand(text: string): string | null {
  const m = /^\/([\w:-]+)\s*$/.exec(text.trim());
  const name = m?.[1];
  return name && (RENDERER.terminalOnlyCommands as readonly string[]).includes(name) ? name : null;
}
