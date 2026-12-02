/**
 * IDX-1595 (b): one line of a Claude Code chat file (`~/.claude/projects/<folder>/<session>.jsonl`, and a helper's `<session>/subagents/agent-*.jsonl`) read
 * for its usage. Shapes verified on real files by the 2 Dec 2026 audit (keys only; no chat text is read or kept): an `assistant` line carries `message.id`,
 * `message.model`, `message.usage` (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `cache_creation.ephemeral_*`),
 * `timestamp`, `sessionId`, `cwd`, `isSidechain`, `agentId`. One reply is written on SEVERAL lines (one per content block, 2 to 10 times; the early lines carry a
 * placeholder `output_tokens`), so the ledger keys on the message id and keeps the largest output. Tokens only: never the line's text.
 */

export interface ClaudeUsageLine {
  messageId: string;
  ts: number;
  model: string | null;
  inTokens: number | null;
  outTokens: number | null;
  cacheWriteTokens: number | null;
  cacheWrite1hTokens: number | null;
  cacheReadTokens: number | null;
  helper: boolean;
  helperId: string | null;
  sessionId: string | null;
  folder: string | null;
}

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/** `fileIsHelper` = the line was read from a helper's own file (`subagents/agent-*.jsonl`); `fileHelperId` = that file's agent id. */
export function claudeUsageLine(line: string, fileIsHelper: boolean, fileHelperId: string | null): ClaudeUsageLine | undefined {
  // Most lines are user turns and tool results: skip them without parsing.
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return undefined;
  let d: unknown;
  try { d = JSON.parse(line); } catch { return undefined; }
  if (typeof d !== 'object' || d === null) return undefined;
  const o = d as Record<string, unknown>;
  if (o['type'] !== 'assistant') return undefined;
  const m = o['message'];
  if (typeof m !== 'object' || m === null) return undefined;
  const msg = m as Record<string, unknown>;
  const id = msg['id'];
  const u = msg['usage'];
  if (typeof id !== 'string' || id === '' || typeof u !== 'object' || u === null) return undefined;
  const model = typeof msg['model'] === 'string' && msg['model'] !== '' ? msg['model'] : null;
  if (model !== null && model.startsWith('<')) return undefined; // a synthetic error reply
  const usage = u as Record<string, unknown>;
  const split = typeof usage['cache_creation'] === 'object' && usage['cache_creation'] !== null ? (usage['cache_creation'] as Record<string, unknown>) : {};
  const ts = typeof o['timestamp'] === 'string' ? Date.parse(o['timestamp']) : typeof o['timestamp'] === 'number' ? o['timestamp'] : NaN;
  if (!Number.isFinite(ts)) return undefined;
  const helper = fileIsHelper || o['isSidechain'] === true;
  const agentId = typeof o['agentId'] === 'string' && o['agentId'] !== '' ? o['agentId'] : null;
  return {
    messageId: id, ts, model, inTokens: n(usage['input_tokens']), outTokens: n(usage['output_tokens']),
    cacheWriteTokens: n(usage['cache_creation_input_tokens']), cacheWrite1hTokens: n(split['ephemeral_1h_input_tokens']), cacheReadTokens: n(usage['cache_read_input_tokens']),
    helper, helperId: helper ? agentId ?? fileHelperId : null,
    sessionId: typeof o['sessionId'] === 'string' ? o['sessionId'] : null, folder: typeof o['cwd'] === 'string' ? o['cwd'] : null,
  };
}
