import { BG_AGENTS, type BgStatus } from './config-bg-agents.js';

/**
 * IDX-236: reads the output of `claude agents --json`. The shape is UNVERIFIED (see config-bg-agents.ts), so every field is looked up under
 * a few names, a value of the wrong type is skipped, and an entry without a usable id is dropped (it could not be stopped or opened anyway).
 * Pure: no I/O, no clock.
 */

export interface ParsedBgAgent {
  id: string; name: string; status: BgStatus; startedAt: number | null; lastLine: string | null; cwd: string | null;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null);
const pick = (o: Record<string, unknown>, keys: readonly string[]): unknown => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const cut = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** A time as ISO text, epoch seconds or epoch milliseconds; anything else is unknown (never 0). */
export function parseTime(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? Math.round(v * 1000) : Math.round(v);
  const s = str(v);
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return parseTime(Number(s));
  const t = Date.parse(s);
  return Number.isNaN(t) || t <= 0 ? null : t;
}

export function parseStatus(v: unknown): BgStatus {
  const s = str(v)?.toLowerCase().replace(/\s+/g, '_');
  if (!s) return 'unknown';
  for (const k of Object.keys(BG_AGENTS.statusWords) as Array<keyof typeof BG_AGENTS.statusWords>) if ((BG_AGENTS.statusWords[k] as readonly string[]).includes(s)) return k;
  return 'unknown';
}

export function parseBgAgents(stdout: string): { ok: true; agents: ParsedBgAgent[]; dropped: number } | { ok: false } {
  if (stdout.length > BG_AGENTS.cli.maxBytes) return { ok: false };
  let json: unknown;
  try { json = JSON.parse(stdout); } catch { return { ok: false }; }
  const list = Array.isArray(json) ? json : (() => { const o = rec(json); const l = o ? pick(o, ['agents', 'sessions', 'items']) : undefined; return Array.isArray(l) ? l : null; })();
  if (!list) return { ok: false };
  const agents: ParsedBgAgent[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const raw of list) {
    const o = rec(raw);
    const id = o ? str(pick(o, ['id', 'session_id', 'sessionId', 'agent_id', 'agentId'])) : null;
    if (!o || !id || !BG_AGENTS.idPattern.test(id) || seen.has(id)) { dropped++; continue; }
    seen.add(id);
    const name = str(pick(o, ['name', 'title', 'summary', 'prompt', 'task']));
    const last = str(pick(o, ['last_line', 'lastLine', 'last_message', 'lastMessage', 'last_output', 'lastOutput', 'activity', 'status_text']));
    agents.push({
      id,
      name: cut(name ?? BG_AGENTS.copy.unnamed, BG_AGENTS.nameChars),
      status: parseStatus(pick(o, ['status', 'state'])),
      startedAt: parseTime(pick(o, ['started_at', 'startedAt', 'created_at', 'createdAt', 'start_time', 'startTime'])),
      lastLine: last ? cut(last, BG_AGENTS.lastLineChars) : null,
      cwd: str(pick(o, ['cwd', 'directory', 'dir', 'project_dir', 'projectDir', 'working_directory', 'workingDirectory'])),
    });
  }
  return { ok: true, agents, dropped };
}

/** The project whose folder holds `cwd` (the longest match wins); null = a folder that is not a project. Plain path prefix, no symlink lookups. */
export function projectFor(cwd: string | null, projects: ReadonlyArray<{ id: string; path: string }>): string | null {
  if (!cwd) return null;
  const norm = (p: string): string => p.replace(/\/+$/, '');
  const c = norm(cwd);
  let best: { id: string; len: number } | null = null;
  for (const p of projects) {
    const pp = norm(p.path);
    if (pp === '') continue;
    if ((c === pp || c.startsWith(`${pp}/`)) && (!best || pp.length > best.len)) best = { id: p.id, len: pp.length };
  }
  return best?.id ?? null;
}

/** Last lines of `claude logs` output. No JSON: the CLI prints terminal text and has no line-count flag (see docs/adapters/claude-background.md). */
export function parsePeek(stdout: string, maxLines: number = BG_AGENTS.peekLines): { lines: string[]; truncated: boolean } {
  const cutBytes = stdout.length > BG_AGENTS.cli.maxBytes;
  const raw = cutBytes ? stdout.slice(-BG_AGENTS.cli.maxBytes) : stdout;
  const parts = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  const cap = BG_AGENTS.peekLineChars;
  const lines = parts.slice(-maxLines).map((l) => (l.length > cap ? `${l.slice(0, cap - 1)}…` : l));
  return { lines, truncated: cutBytes || parts.length > maxLines };
}
