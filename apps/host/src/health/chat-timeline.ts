import { HEALTH } from '@idx/protocol/config';
import type { ChatTimeline, TimelineEvent } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/*
 * Ticket 521: one chat's timeline, read from its stored rows (messages, permissions, time_spans). Read-only, rules only. Events carry a kind,
 * a time and at most a tool name, a duration or an outcome: never prompt text, answers, commands or paths.
 */

/** Rows read per step. */
const TIMELINE_PAGE = 500;

type Part = { type?: string; [k: string]: unknown };
const parse = (raw: string): Part[] => { try { const v: unknown = JSON.parse(raw); return Array.isArray(v) ? (v as Part[]) : []; } catch { return []; } };

export function chatTimeline(db: Db, sessionId: string): ChatTimeline {
  const events: TimelineEvent[] = [];
  const created = db.prepare('SELECT created_at AS t FROM sessions WHERE id = ?').get(sessionId) as { t: number } | undefined;
  if (created) events.push({ ts: created.t, kind: 'start' });

  // IDX-1679: the chat is read in pages of `TIMELINE_PAGE` rows by (ts, rowid), never all at once: one very large chat must not hold every row in memory at one time.
  const toolNames = new Map<string, string>();
  let afterTs = Number.MIN_SAFE_INTEGER;
  let afterRow = 0;
  const page = db.prepare(`SELECT role, parts, ts, rowid AS seq FROM messages WHERE session_id = ? AND (ts > ? OR (ts = ? AND rowid > ?)) ORDER BY ts, rowid LIMIT ${TIMELINE_PAGE}`);
  for (;;) {
    const rows = page.all(sessionId, afterTs, afterTs, afterRow) as Array<{ role: string; parts: string; ts: number; seq: number }>;
    for (const r of rows) {
      const parts = parse(r.parts);
      for (const p of parts) if (p.type === 'tool_use' && typeof p.id === 'string' && typeof p.name === 'string') toolNames.set(p.id, p.name);
      if (r.role === 'user' && parts.some((p) => p.type === 'text') && !parts.some((p) => p.type === 'tool_result')) events.push({ ts: r.ts, kind: 'turn' });
      for (const p of parts) {
        if (p.type === 'worked' && typeof p.durationMs === 'number') events.push({ ts: r.ts, kind: 'turn_end', durationMs: p.durationMs });
        else if (p.type === 'tool_result' && p.isError === true) {
          const name = typeof p.id === 'string' ? toolNames.get(p.id) : undefined;
          events.push({ ts: r.ts, kind: 'tool_failure', ...(name ? { subject: name } : {}) });
        }
      }
    }
    if (rows.length < TIMELINE_PAGE) break;
    const last = rows[rows.length - 1]!;
    afterTs = last.ts;
    afterRow = last.seq;
  }
  const perms = db.prepare('SELECT tool, resolved_as AS r, ts FROM permissions WHERE session_id = ? ORDER BY ts').all(sessionId) as Array<{ tool: string; r: string | null; ts: number }>;
  for (const p of perms) events.push({ ts: p.ts, kind: 'approval', subject: p.tool, outcome: p.r ?? 'pending' });
  const waits = db.prepare(`SELECT start_ts AS s, end_ts AS e, end_cause AS c FROM time_spans WHERE session_id = ? AND kind = 'wait' ORDER BY start_ts`).all(sessionId) as Array<{ s: number; e: number | null; c: string | null }>;
  for (const w of waits) {
    const d = w.e === null ? undefined : w.e - w.s;
    if (d !== undefined && d < HEALTH.timeline.minWaitMs) continue;
    events.push({ ts: w.s, kind: 'wait', ...(d !== undefined ? { durationMs: d } : {}), ...(w.c ? { outcome: w.c } : {}) });
  }
  const order = { start: 0, turn: 1, approval: 2, wait: 3, tool_failure: 4, turn_end: 5 } as const;
  events.sort((a, b) => a.ts - b.ts || order[a.kind] - order[b.kind]);
  const truncated = events.length > HEALTH.timeline.maxEvents;
  return { sessionId, events: truncated ? events.slice(-HEALTH.timeline.maxEvents) : events, truncated };
}
