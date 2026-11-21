import { CHAT_INFO, CONTEXT_MAP } from '#config';
import type { ContextMap, Message } from '../host/rpc';
import type { ToolCall } from '../chat/timeline';
import { mcpName, str } from '../chat/toolSteps';

/**
 * The Details column's pure parts: how full the context is and what fills it (from the CLI's own reading), and what the chat used (from
 * its own tool steps). Nothing here guesses: a CLI that reports less gives a smaller answer, never an invented one.
 */

type SliceKey = ContextMap['slices'][number]['key'];

/** Colour role of a slice: four data hues for the big readers, ink steps for the rest, quiet for the reserve. Never the accent, never a status colour. */
export type SliceTone = 'chart-1' | 'chart-2' | 'chart-3' | 'chart-4' | 'ink-1' | 'ink-2' | 'ink-3' | 'reserve' | 'free';
export const SLICE_TONE: Readonly<Record<SliceKey, SliceTone>> = {
  messages: 'chart-1', rules: 'chart-2', mcp: 'chart-3', tools: 'chart-4', system: 'ink-1', skills: 'ink-2', agents: 'ink-3', other: 'ink-3', buffer: 'reserve', free: 'free',
};

export interface ContextRow { key: string; slice: SliceKey; label: string; tokens: number; share: string; tone: SliceTone; items?: { name: string; tokens: number }[] | undefined; more?: number | undefined }
export interface ContextView {
  /** breakdown = every category; total = used and window only; none = nothing known; waiting = a breakdown CLI not running yet; estimate = the total, split by what the app itself knows of the chat. */
  level: 'breakdown' | 'total' | 'none' | 'waiting' | 'estimate';
  /** Only on `estimate`: the parts the app worked out itself, summing to `used` (the rest is `other`). */
  estimate?: { id: BucketId; tokens: number }[] | undefined;
  used?: number | undefined;
  max?: number | undefined;
  /** "19%" (one decimal under 10). */
  usedShare?: string | undefined;
  /** 0–100 for the bar. */
  usedPercent?: number | undefined;
  /** In-window rows that use space, largest first. */
  rows: ContextRow[];
  /** The compaction reserve and the free space, after a gap. */
  reserve: ContextRow[];
  deferredTokens?: number | undefined;
  /** Rows that can be opened, with how many things are inside. */
  groups: { slice: SliceKey; label: string; count: number; items: { name: string; tokens: number }[] }[];
}

const pctOf = (used: number, max: number): number => (max > 0 ? Math.min(100, Math.max(0, (used / max) * 100)) : 0);

/** The context section from what the CLI said: the on-demand breakdown when it exists, else the last total from a reply, else nothing. */
export function contextView(map: ContextMap | null, total: { usedTokens: number; maxTokens: number } | null, level: 'breakdown' | 'total' | 'none'): ContextView {
  const totals = (): ContextView => {
    if (!total || total.maxTokens <= 0) return { level: level === 'none' ? 'none' : 'total', rows: [], reserve: [], groups: [] };
    return { level: 'total', used: total.usedTokens, max: total.maxTokens, usedShare: CHAT_INFO.context.share(total.usedTokens, total.maxTokens), usedPercent: pctOf(total.usedTokens, total.maxTokens), rows: [], reserve: [], groups: [] };
  };
  // A total the app already has (the ring shows it) is shown even for an agent that never reports a breakdown.
  if (level === 'none') return totals();
  if (level === 'total' || !map || map.level !== 'breakdown') return totals();
  if (map.waiting || map.slices.length === 0) return total ? { ...totals(), level: 'waiting' } : { level: 'waiting', rows: [], reserve: [], groups: [] };
  // The window: the CLI's own max, else the sum of every slice (free space included, so the shares still add up to 100).
  const sum = map.slices.reduce((n, s) => n + s.tokens, 0);
  const max = map.maxTokens && map.maxTokens > 0 ? map.maxTokens : sum;
  const usedSlices = map.slices.filter((s) => s.key !== 'free' && s.key !== 'buffer');
  const used = map.usedTokens ?? usedSlices.reduce((n, s) => n + s.tokens, 0);
  const row = (s: ContextMap['slices'][number], i: number): ContextRow => ({
    key: `${s.key}:${s.label ?? ''}:${i}`, slice: s.key, label: s.label ?? CONTEXT_MAP.labels[s.key], tokens: s.tokens, share: CHAT_INFO.context.share(s.tokens, max), tone: SLICE_TONE[s.key],
    ...(s.items && s.items.length > 0 ? { items: s.items } : {}), ...(s.more ? { more: s.more } : {}),
  });
  const rows = usedSlices.map(row).filter((r) => r.tokens > 0).sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));
  const reserve = map.slices.map(row).filter((r) => r.slice === 'buffer' || r.slice === 'free').sort((a, b) => (a.slice === 'buffer' ? -1 : 1) - (b.slice === 'buffer' ? -1 : 1));
  const groups = (['mcp', 'rules', 'agents', 'skills'] as const).flatMap((k) => {
    const s = map.slices.find((x) => x.key === k);
    const items = s?.items ?? [];
    const count = items.length + (s?.more ?? 0);
    return count > 0 ? [{ slice: k, label: CHAT_INFO.context.counts[k] ?? CONTEXT_MAP.labels[k], count, items }] : [];
  });
  return { level: 'breakdown', used, max, usedShare: CHAT_INFO.context.share(used, max), usedPercent: pctOf(used, max), rows, reserve, ...(map.deferredTokens ? { deferredTokens: map.deferredTokens } : {}), groups };
}

/** The five plain-word buckets of the Context block, in drawing order, and the one for the space that is left. */
export type BucketId = 'messages' | 'memory' | 'servers' | 'tools' | 'other' | 'free' | 'yours' | 'replies' | 'results';
export const BUCKET_ORDER = ['messages', 'memory', 'servers', 'tools', 'other'] as const satisfies readonly BucketId[];
/** The estimate's own order: what you sent, what the agent said, what tools and files gave back, instruction files, the rest. */
const ESTIMATE_ORDER = ['yours', 'replies', 'results', 'memory', 'other'] as const satisfies readonly BucketId[];
const BUCKET_OF: Readonly<Record<SliceKey, BucketId>> = { messages: 'messages', rules: 'memory', mcp: 'servers', tools: 'tools', system: 'other', skills: 'other', agents: 'other', other: 'other', buffer: 'free', free: 'free' };
export interface Bucket { id: BucketId; label: string; tokens: number; share: string; percent: number }

/**
 * What fills the window, in five words and the space left (only when the agent reports a breakdown). The compaction reserve is space not yet
 * used, so it is counted in the free row. Shares come from the window; nothing is estimated.
 */
export function contextBuckets(view: ContextView): Bucket[] {
  if (view.level === 'estimate' && view.estimate && view.max && view.used !== undefined) {
    const max = view.max;
    const out: Bucket[] = ESTIMATE_ORDER.flatMap((id) => {
      const tokens = view.estimate!.find((e) => e.id === id)?.tokens ?? 0;
      return tokens > 0 ? [{ id, label: CHAT_INFO.context.buckets[id], tokens, share: CHAT_INFO.context.share(tokens, max), percent: pctOf(tokens, max) }] : [];
    });
    const free = Math.max(0, max - view.used);
    out.push({ id: 'free', label: CHAT_INFO.context.buckets.free, tokens: free, share: CHAT_INFO.context.share(free, max), percent: pctOf(free, max) });
    return out;
  }
  if (view.level !== 'breakdown' || !view.max || view.used === undefined) return [];
  const max = view.max;
  const sums = new Map<BucketId, number>();
  for (const r of view.rows) sums.set(BUCKET_OF[r.slice], (sums.get(BUCKET_OF[r.slice]) ?? 0) + r.tokens);
  const out: Bucket[] = BUCKET_ORDER.flatMap((id) => {
    const tokens = sums.get(id) ?? 0;
    return tokens > 0 ? [{ id, label: CHAT_INFO.context.buckets[id], tokens, share: CHAT_INFO.context.share(tokens, max), percent: pctOf(tokens, max) }] : [];
  });
  const free = Math.max(0, max - view.used);
  out.push({ id: 'free', label: CHAT_INFO.context.buckets.free, tokens: free, share: CHAT_INFO.context.share(free, max), percent: pctOf(free, max) });
  return out;
}

/** Rough tokens of a text: four characters to a token. Only ever used for an estimate, and the estimate says so. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/**
 * For an agent that reports only a total: split that total by what the app itself holds of the chat. Your messages, the agent's replies, what tools
 * and files gave back, and the instruction files it read are counted from the transcript; "everything else" is the total minus those, so the parts
 * always add up to the total. Tool and tool-server definitions are not known to the app, so they sit inside "everything else". When the counted
 * parts are more than the total, they are scaled down to fit. Nothing counted (or no total) gives null: show the total alone.
 */
export function estimatedContext(view: ContextView, messages: readonly Pick<Message, 'role' | 'parts'>[]): ContextView | null {
  if (view.level !== 'total' || view.used === undefined || view.max === undefined || view.used <= 0) return null;
  const readPath = new Map<string, string>();
  for (const m of messages) for (const p of m.parts) {
    if (p.type === 'tool_use' && READ_TOOLS.has(p.name)) {
      const path = str(p.input, 'file_path') ?? str(p.input, 'path');
      if (path && INSTRUCTION_FILE.test(path)) readPath.set(p.id, path);
    }
  }
  const raw: Record<'yours' | 'replies' | 'results' | 'memory', number> = { yours: 0, replies: 0, results: 0, memory: 0 };
  for (const m of messages) for (const p of m.parts) {
    if (p.type === 'text') raw[m.role === 'user' ? 'yours' : 'replies'] += estimateTokens(p.text);
    else if (p.type === 'thinking') raw.replies += estimateTokens(p.text);
    else if (p.type === 'tool_use') raw.results += estimateTokens(JSON.stringify(p.input ?? ''));
    else if (p.type === 'tool_result') raw[readPath.has(p.id) ? 'memory' : 'results'] += estimateTokens(p.output);
  }
  const counted = raw.yours + raw.replies + raw.results + raw.memory;
  if (counted <= 0) return null;
  const scale = counted > view.used ? view.used / counted : 1;
  const parts: { id: BucketId; tokens: number }[] = (['yours', 'replies', 'results', 'memory'] as const).map((id) => ({ id, tokens: Math.floor(raw[id] * scale) })).filter((e) => e.tokens > 0);
  const known = parts.reduce((n, e) => n + e.tokens, 0);
  if (known <= 0) return null;
  if (view.used - known > 0) parts.push({ id: 'other', tokens: view.used - known });
  return { ...view, level: 'estimate', estimate: parts };
}

/** Bar segments in drawing order (largest first), each a width in percent of the window; free space is the empty track. */
export function barSegments(view: ContextView): { key: string; tone: SliceTone; percent: number }[] {
  if (view.level === 'breakdown' && view.max) {
    const max = view.max;
    return [...view.rows, ...view.reserve.filter((r) => r.slice === 'buffer')].map((r) => ({ key: r.key, tone: r.tone, percent: pctOf(r.tokens, max) })).filter((s) => s.percent > 0);
  }
  if (view.level === 'estimate' && view.estimate && view.max) {
    const max = view.max;
    return ESTIMATE_ORDER.flatMap((id) => { const t = view.estimate!.find((e) => e.id === id)?.tokens ?? 0; return t > 0 ? [{ key: id, tone: 'ink-1' as const, percent: pctOf(t, max) }] : []; });
  }
  return view.usedPercent !== undefined ? [{ key: 'used', tone: 'ink-1' as const, percent: view.usedPercent }] : [];
}

/** Instruction and memory files the CLIs read by name (Claude, Codex, Gemini, Grok, Kimi), and Claude's rules folder. */
const INSTRUCTION_FILE = /(^|\/)(CLAUDE|AGENTS|GEMINI|GROK|KIMI|CLAUDE\.local)\.md$|(^|\/)\.claude\/(rules|memory)\//i;
const READ_TOOLS = new Set(['Read', 'read_file', 'ReadFile', 'view']);
const AGENT_TOOLS = new Set(['Agent', 'Task']);

export interface UsedCount { name: string; count: number; failed: number }
export interface UsedInChat {
  tools: UsedCount[];
  servers: { name: string; count: number; failed: number; tools: UsedCount[] }[];
  files: UsedCount[];
  agents: UsedCount[];
}

const bump = (m: Map<string, UsedCount>, name: string, failed: boolean): UsedCount => {
  const row = m.get(name) ?? { name, count: 0, failed: 0 };
  row.count += 1;
  if (failed) row.failed += 1;
  m.set(name, row);
  return row;
};
const byCount = (a: UsedCount, b: UsedCount): number => b.count - a.count || a.name.localeCompare(b.name);

/** What the chat really used, counted from its tool steps: built-in tools, tool servers (MCP) and their tools, instruction files it read, helpers it started. */
export function usedInChat(calls: readonly ToolCall[]): UsedInChat {
  const tools = new Map<string, UsedCount>();
  const servers = new Map<string, { row: UsedCount; tools: Map<string, UsedCount> }>();
  const files = new Map<string, UsedCount>();
  const agents = new Map<string, UsedCount>();
  for (const c of calls) {
    const failed = c.isError === true;
    const mcp = mcpName(c.name);
    if (mcp) {
      const s = servers.get(mcp.server) ?? { row: { name: mcp.server, count: 0, failed: 0 }, tools: new Map<string, UsedCount>() };
      s.row.count += 1;
      if (failed) s.row.failed += 1;
      bump(s.tools, mcp.tool, failed);
      servers.set(mcp.server, s);
      continue;
    }
    bump(tools, c.name, failed);
    if (AGENT_TOOLS.has(c.name)) bump(agents, str(c.input, 'subagent_type') ?? c.name, failed);
    if (READ_TOOLS.has(c.name)) {
      const path = str(c.input, 'file_path') ?? str(c.input, 'path');
      if (path && INSTRUCTION_FILE.test(path)) bump(files, path, failed);
    }
  }
  return {
    tools: [...tools.values()].sort(byCount),
    servers: [...servers.values()].map((s) => ({ ...s.row, tools: [...s.tools.values()].sort(byCount) })).sort(byCount),
    files: [...files.values()].sort(byCount),
    agents: [...agents.values()].sort(byCount),
  };
}

/** A path inside the project as the project shows it; outside it stays whole. */
export function projectRelative(path: string, root: string): string {
  const r = root.endsWith('/') ? root : `${root}/`;
  return root && path.startsWith(r) ? path.slice(r.length) : path;
}
