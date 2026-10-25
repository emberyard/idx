import { CONTEXT_MAP } from './config.js';
import type { ContextItem, ContextMap, ContextSlice } from './schemas/entities.js';

/**
 * IDX-537: Claude Code's `/context` data (SDK `getContextUsage({ detail: 'full' })`) as a ContextMap. Structural on purpose: it names only the fields
 * read, so a newer SDK adding fields changes nothing, and a wrong shape (a missing list, a non-number) gives `null`, never a half-filled map.
 */
export interface ClaudeContextUsage {
  categories: { name: string; tokens: number; kind: 'used' | 'free' | 'buffer' | 'deferred' }[];
  totalTokens: number;
  maxTokens: number;
  model?: string;
  memoryFiles?: { path: string; tokens: number }[];
  mcpTools?: { name: string; serverName: string; tokens: number; isLoaded?: boolean }[];
  agents?: { agentType: string; tokens: number }[];
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const KINDS = ['used', 'free', 'buffer', 'deferred'];

/** Largest first; the rest are counted, not listed. Names are the CLI's own. */
function topItems(rows: readonly ContextItem[]): Pick<ContextSlice, 'items' | 'more'> {
  const sorted = rows.filter((r) => r.tokens > 0).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  if (sorted.length === 0) return {};
  const shown = sorted.slice(0, CONTEXT_MAP.itemsMax);
  const more = sorted.length - shown.length;
  return { items: shown, ...(more > 0 ? { more } : {}) };
}

export function claudeContextMap(raw: unknown, sessionId: string, now: number): ContextMap | null {
  const u = raw as Partial<ClaudeContextUsage> | null | undefined;
  if (!u || !Array.isArray(u.categories) || !num(u.totalTokens) || !num(u.maxTokens)) return null;
  const slices = new Map<ContextSlice['key'] | `other:${string}`, ContextSlice>();
  let deferredTokens = 0;
  for (const c of u.categories) {
    if (!c || typeof c.name !== 'string' || !num(c.tokens) || !KINDS.includes(c.kind)) return null;
    const tokens = Math.round(c.tokens);
    if (c.kind === 'deferred') { deferredTokens += tokens; continue; }
    // The row's `kind` decides free and buffer; the English name only classifies used rows.
    const known = CONTEXT_MAP.claudeNames[c.name.trim().toLowerCase()];
    const key: ContextSlice['key'] = c.kind === 'free' ? 'free' : c.kind === 'buffer' ? 'buffer' : (known ?? 'other');
    const slotKey = key === 'other' && !known ? (`other:${c.name}` as const) : key;
    const prev = slices.get(slotKey);
    if (prev) prev.tokens += tokens;
    else slices.set(slotKey, { key, tokens, ...(key === 'other' && !known ? { label: c.name } : {}) });
  }
  const attach = (key: ContextSlice['key'], rows: ContextItem[]): void => {
    const s = slices.get(key);
    if (s) Object.assign(s, topItems(rows));
  };
  if (Array.isArray(u.memoryFiles)) attach('rules', u.memoryFiles.filter((f) => f && typeof f.path === 'string' && num(f.tokens)).map((f) => ({ name: f.path, tokens: Math.round(f.tokens) })));
  if (Array.isArray(u.mcpTools)) {
    const byServer = new Map<string, number>();
    for (const t of u.mcpTools) if (t && typeof t.serverName === 'string' && num(t.tokens) && t.isLoaded !== false) byServer.set(t.serverName, (byServer.get(t.serverName) ?? 0) + Math.round(t.tokens));
    attach('mcp', [...byServer].map(([name, tokens]) => ({ name, tokens })));
  }
  if (Array.isArray(u.agents)) attach('agents', u.agents.filter((a) => a && typeof a.agentType === 'string' && num(a.tokens)).map((a) => ({ name: a.agentType, tokens: Math.round(a.tokens) })));
  const order = (s: ContextSlice): number => CONTEXT_MAP.order.indexOf(s.key);
  const ordered = [...slices.values()].filter((s) => s.tokens > 0).sort((a, b) => order(a) - order(b));
  return {
    sessionId, cli: 'claude', level: 'breakdown',
    ...(typeof u.model === 'string' && u.model ? { model: u.model } : {}),
    usedTokens: Math.round(u.totalTokens), maxTokens: Math.round(u.maxTokens),
    slices: ordered,
    ...(deferredTokens > 0 ? { deferredTokens } : {}),
    takenAt: now,
  };
}
