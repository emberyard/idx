import { CLI_BRIDGE } from '#config';
import { idxReadToolOf } from '@idx/protocol/config-control';
import { MASTER_CHAT, WORK_PRIORITIES, WORK_STATES, type WorkPriority, type WorkState } from '@idx/protocol/config-master';

/** One result row, read from the master's own `idx_work_find` / `idx_work_list` tool result (the app's tool server answers JSON; never the model's prose). */
export interface FoundRow {
  key: string;
  /** The work item (null = a chat that is not on the work list). */
  itemId: string | null;
  title: string;
  /** One line of what the owner chat did (chat text; null = not given or nothing done yet). */
  did: string | null;
  /** The item's state when the tool answered; the row shows the chat's live state instead when the chat is here. */
  state: WorkState;
  closed: boolean;
  priority: WorkPriority;
  priorityBy: 'person' | 'master' | null;
  lastActivityAt: number | null;
  /** The owner chat (null = none, or gone). */
  chatId: string | null;
  excerpt: string | null;
  excerptAt: number | null;
  excerptChatId: string | null;
  excerptMessageId: string | null;
}

/**
 * True only for a work-list tool of THE APP'S OWN tool server (`CLI_BRIDGE.serverName`, the name the app registers it under), in the naming each agent
 * gives it (`mcp__idx__x`, `idx__x`, ...). A tool of any other server that happens to end in the same name is not the app's answer and draws nothing.
 */
export const isWorkResultTool = (name: string): boolean => idxReadToolOf(name, CLI_BRIDGE.serverName, MASTER_CHAT.results.tools) !== null;

const rec = (v: unknown): Record<string, unknown> | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The tool's JSON, whether stored bare or as the SDK's content blocks (`[{type:'text',text:'{...}'}]`). */
export function toolJson(output: string): unknown {
  let v: unknown;
  try { v = JSON.parse(output); } catch { return null; }
  if (Array.isArray(v)) {
    for (const b of v) { const r = rec(b); if (r && r.type === 'text' && typeof r.text === 'string') { const inner = toolJson(r.text); if (inner !== null) return inner; } }
    return null;
  }
  return v;
}

/** The rows a work-list tool answered; [] for anything else (an error, another tool, a shape this build does not know). */
export function parseWorkResult(output: string | null | undefined): FoundRow[] {
  if (!output) return [];
  const top = rec(toolJson(output));
  const list = top && Array.isArray(top.rows) ? top.rows : top && Array.isArray(top.items) ? top.items : null;
  if (!list) return [];
  const out: FoundRow[] = [];
  for (const raw of list) {
    const r = rec(raw);
    const title = r ? str(r.title) : null;
    if (!r || !title) continue;
    const owner = rec(r.owner);
    const id = str(r.id);
    const state = WORK_STATES.find((x) => x === r.state) ?? 'open';
    const chatId = owner && owner.missing !== true ? str(owner.chatId) : null;
    out.push({
      key: id ?? `chat:${chatId ?? title}`, itemId: id, title, did: str(r.did), state, closed: r.closed === true || state === 'done',
      priority: WORK_PRIORITIES.find((x) => x === r.priority) ?? 'normal', priorityBy: r.priorityBy === 'person' || r.priorityBy === 'master' ? r.priorityBy : null,
      lastActivityAt: num(r.lastActivityAt), chatId,
      excerpt: r.matchedOn === 'text' ? str(r.excerpt) : null, excerptAt: num(r.excerptAt), excerptChatId: str(r.excerptChatId), excerptMessageId: str(r.excerptMessageId),
    });
    if (out.length >= MASTER_CHAT.limits.listMax) break;
  }
  return out;
}
