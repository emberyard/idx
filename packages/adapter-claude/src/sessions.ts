import type { DriverMessage, Part } from '@idx/protocol/driver';
import { blockToPart, isObj, toolResultBlocks, userText } from './mapper.js';
import { realSessionFns, type SessionStoreFns } from './transport.js';

export interface ClaudeSessionSummary {
  providerSessionId: string;
  title: string;
  lastModified: number;
  cwd?: string | undefined;
  gitBranch?: string | undefined;
  createdAt?: number | undefined;
  firstPrompt?: string | undefined;
}

export async function listClaudeSessions(
  opts: { dir?: string; limit?: number; offset?: number } = {},
  fns: SessionStoreFns = realSessionFns,
): Promise<ClaudeSessionSummary[]> {
  const rows = await fns.listSessions({ ...opts, includeProgrammatic: true });
  return rows.map((r) => ({
    providerSessionId: r.sessionId, title: r.customTitle ?? r.summary, lastModified: r.lastModified,
    cwd: r.cwd, gitBranch: r.gitBranch, createdAt: r.createdAt, firstPrompt: r.firstPrompt,
  }));
}

export interface ClaudeHistory { messages: DriverMessage[]; checkpoints: Array<{ messageId: string; checkpointId: string }> }

export async function loadClaudeHistory(
  providerSessionId: string,
  sessionId: string,
  opts: { now?: () => number; fns?: SessionStoreFns } = {},
): Promise<ClaudeHistory> {
  const fns = opts.fns ?? realSessionFns;
  const now = opts.now ?? Date.now;
  const rows = await fns.getSessionMessages(providerSessionId);
  const messages: DriverMessage[] = [];
  const checkpoints: ClaudeHistory['checkpoints'] = [];
  const assistantAt = new Map<string, number>();
  for (const row of rows) {
    if (row.parent_tool_use_id !== null) continue;
    const msg = isObj(row.message) ? row.message : {};
    if (row.type === 'assistant') {
      const id = typeof msg.id === 'string' ? msg.id : row.uuid;
      const parts = (Array.isArray(msg.content) ? msg.content : []).map(blockToPart).filter((p): p is Part => p !== undefined);
      if (parts.length === 0) continue;
      const at = assistantAt.get(id);
      const prev = at === undefined ? undefined : messages[at];
      if (at === undefined || prev === undefined) {
        assistantAt.set(id, messages.length);
        messages.push({ id, sessionId, role: 'assistant', parts, ts: now() });
      } else {
        messages[at] = { ...prev, parts: [...prev.parts, ...parts] };
      }
    } else if (row.type === 'user') {
      const results = toolResultBlocks(msg.content);
      if (results.length > 0) {
        for (const r of results) {
          messages.push({ id: `tool:${r.id}`, sessionId, role: 'tool', ts: now(), parts: [{ type: 'tool_result', id: r.id, output: r.output, isError: r.isError }] });
        }
        continue;
      }
      const text = userText(msg.content);
      if (text.length === 0) continue;
      messages.push({ id: row.uuid, sessionId, role: 'user', ts: now(), parts: [{ type: 'text', text }] });
      checkpoints.push({ messageId: row.uuid, checkpointId: row.uuid });
    }
  }
  return { messages, checkpoints };
}
