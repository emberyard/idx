import { RENDERER, shortcutInfo } from '#config';
import type { FileNode, SlashCommand } from '../host/rpc';
import { fuzzyScore } from '../lib/fuzzy';

export interface Trigger { kind: '@' | '/'; query: string; start: number; end: number }

const escapeKey = (key: string): string => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function detectTrigger(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const slashKey = escapeKey(shortcutInfo('composer.command').keys[0] ?? '');
  const mentionKey = escapeKey(shortcutInfo('composer.mention').keys[0] ?? '');
  const slash = new RegExp(`^${slashKey}([\\w:.-]*)$`).exec(before);
  if (slash) return { kind: '/', query: slash[1] ?? '', start: 0, end: caret };
  const at = new RegExp(`(?:^|\\s)${mentionKey}([^\\s${mentionKey}]*)$`).exec(before);
  if (at) {
    const q = at[1] ?? '';
    return { kind: '@', query: q, start: caret - q.length - 1, end: caret };
  }
  return null;
}

export function applyCompletion(text: string, t: Trigger, insert: string): { text: string; caret: number } {
  // A directory (`@src/`) keeps the picker going one level down: no trailing space.
  if (insert.endsWith('/')) return { text: `${text.slice(0, t.start)}${insert}${text.slice(t.end)}`, caret: t.start + insert.length };
  // Mid-text (the next character is already whitespace): no second space.
  const after = text.slice(t.end);
  const space = /^\s/.test(after) ? '' : ' ';
  return { text: `${text.slice(0, t.start)}${insert}${space}${after}`, caret: t.start + insert.length + space.length };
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

/** Terminal-only: flagged by the host (the CLI's own list) or in the config list (login, plugin, hooks, …). */
export const isTerminalOnly = (c: Pick<SlashCommand, 'name' | 'terminalOnly'>): boolean =>
  c.terminalOnly === true || (RENDERER.terminalOnlyCommands as readonly string[]).includes(c.name);

/** `/name` alone is a terminal-only command → its name (sending it opens a terminal instead). */
export function terminalCommand(text: string, flagged: ReadonlySet<string> = new Set()): string | null {
  const m = /^\/([\w:.-]+)\s*$/.exec(text.trim());
  const name = m?.[1];
  return name && (flagged.has(name) || isTerminalOnly({ name })) ? name : null;
}

/** `/` menu ranking: fuzzy on the name; a query found only in the description ranks after every name match. */
export function rankCommands(commands: readonly SlashCommand[], query: string, limit: number): SlashCommand[] {
  const q = query.toLowerCase();
  const seen = new Set<string>();
  return commands
    .filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)))
    .map((c, i) => {
      const name = fuzzyScore(query, c.name);
      const score = name ?? (q && c.description.toLowerCase().includes(q) ? -1 : null);
      return { c, i, score };
    })
    .filter((x): x is { c: SlashCommand; i: number; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}

/** `@` ranking: the better of the full path and the file name, so `@button` finds `src/ui/Button.tsx` first. */
export function rankPaths<T>(items: readonly T[], query: string, limit: number, key: (t: T) => string): T[] {
  return items
    .map((item) => {
      const p = key(item);
      const base = p.slice(p.lastIndexOf('/', p.length - 2) + 1);
      const a = fuzzyScore(query, p);
      const b = fuzzyScore(query, base);
      const score = a === null ? b : b === null ? a : Math.max(a, b);
      return { item, score, len: p.length };
    })
    .filter((x): x is { item: T; score: number; len: number } => x.score !== null)
    .sort((x, y) => y.score - x.score || x.len - y.len)
    .slice(0, limit)
    .map((x) => x.item);
}

const editDistance = (a: string, b: string): number => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
};

/** ticket 1843: `/word` alone that no command of this CLI has, but one is within a couple of edits (a typo): the typed word and the nearest name. */
export function unknownCommand(text: string, names: readonly string[]): { typed: string; suggestion: string } | null {
  const typed = /^\/([\w:.-]+)\s*$/.exec(text.trim())?.[1];
  if (!typed || names.length === 0 || names.includes(typed)) return null;
  let best: { name: string; d: number } | null = null;
  for (const name of names) {
    const d = editDistance(typed.toLowerCase(), name.toLowerCase());
    if (d <= RENDERER.unknownCommand.maxDistance && (!best || d < best.d)) best = { name, d };
  }
  return best ? { typed, suggestion: best.name } : null;
}
