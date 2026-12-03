import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ApiUsage } from '@idx/protocol/driver';

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);

/**
 * IDX-1595: one `assistant` message's own usage for the lasting ledger. The SDK passes the message on several times while it streams
 * (one per content block) with the same `message.id`; the ledger keeps the largest figure per id, so each reply counts once. A reply made by a
 * helper (sub-agent) carries the tool call that started it as `parent_tool_use_id`. A figure the message does not carry is absent, never 0.
 * A synthetic error reply (`<synthetic>` model) or one with no id has nothing to record.
 */
export function apiUsageOf(msg: SDKMessage): ApiUsage | undefined {
  if (msg.type !== 'assistant') return undefined;
  const m = msg.message as { id?: unknown; model?: unknown; usage?: unknown };
  if (typeof m.id !== 'string' || m.id === '') return undefined;
  const model = typeof m.model === 'string' && m.model !== '' ? m.model : undefined;
  if (model !== undefined && model.startsWith('<')) return undefined;
  const u = (typeof m.usage === 'object' && m.usage !== null ? m.usage : {}) as Record<string, unknown>;
  const split = (typeof u['cache_creation'] === 'object' && u['cache_creation'] !== null ? u['cache_creation'] : {}) as Record<string, unknown>;
  const parent = (msg as { parent_tool_use_id?: unknown }).parent_tool_use_id;
  const out: ApiUsage = { messageId: m.id };
  const set = <K extends keyof ApiUsage>(k: K, v: ApiUsage[K]): void => { if (v !== undefined) out[k] = v; };
  set('model', model);
  set('inputTokens', num(u['input_tokens']));
  set('outputTokens', num(u['output_tokens']));
  set('cacheWriteTokens', num(u['cache_creation_input_tokens']));
  set('cacheWrite1hTokens', num(split['ephemeral_1h_input_tokens']));
  set('cacheReadTokens', num(u['cache_read_input_tokens']));
  if (typeof parent === 'string' && parent !== '') out.helperId = parent;
  return out;
}
