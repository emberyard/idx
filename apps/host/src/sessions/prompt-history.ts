/**
 * ticket 1989: a project's newest user rows without one long query. Sorting every user row of a big project took about 3 s
 * on a cold disk, with the whole host waiting. Each chat is walked newest first in small pages over (session_id, ts), the
 * chats are merged by (ts, rowid), and the walk yields to the event loop between pages. The order is exactly
 * `ORDER BY ts DESC, rowid DESC` over the project, so it can stop as soon as the caller has enough.
 */
import { PROMPT_HISTORY } from '@idx/protocol/config';
import type Database from 'better-sqlite3';

interface Row { ts: number; row: number; parts: string | null }
interface Chat { id: string; buf: Row[]; next: number; ts: number; row: number; more: boolean }

/** True when `a` holds the newer row (or may still hold it). */
function newer(a: Chat, b: Chat): boolean {
  const x = a.buf[a.next] ?? a;
  const y = b.buf[b.next] ?? b;
  return x.ts !== y.ts ? x.ts > y.ts : x.row > y.row;
}

/** Restores the max-heap below `i`. */
function sink(heap: Chat[], i: number): void {
  for (;;) {
    let best = i;
    for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && newer(heap[k]!, heap[best]!)) best = k;
    if (best === i) return;
    [heap[i], heap[best]] = [heap[best]!, heap[i]!];
    i = best;
  }
}

/**
 * Hands `take` the `parts` of the project's user rows and `!` rows, newest first, up to `scanRows` of them, or until it
 * answers false. Rows after `upTo` (written during the walk) are left to the caller's incremental read.
 */
export async function walkPromptRows(
  stmt: (sql: string) => Database.Statement, projectId: string, upTo: number, take: (parts: string) => boolean,
): Promise<void> {
  const chats = stmt(`SELECT s.id AS id, (SELECT m.ts FROM messages m WHERE m.session_id = s.id ORDER BY m.ts DESC LIMIT 1) AS ts
    FROM sessions s WHERE s.project_id = ?`).all(projectId) as Array<{ id: string; ts: number | null }>;
  const page = stmt(`SELECT m.ts AS ts, m.rowid AS row,
      CASE WHEN +m.rowid <= @upTo AND ((m.role = 'user' AND m.parent_tool_use_id IS NULL) OR m.id LIKE 'shell:%') THEN m.parts END AS parts
    FROM messages m WHERE m.session_id = @id AND (m.ts, m.rowid) < (@ts, @row) ORDER BY m.ts DESC, m.rowid DESC LIMIT @n`);
  const heap: Chat[] = chats.flatMap((c) => (c.ts === null ? [] : [{ id: c.id, buf: [], next: 0, ts: c.ts, row: Number.MAX_SAFE_INTEGER, more: true }]));
  for (let i = (heap.length >> 1) - 1; i >= 0; i--) sink(heap, i);
  let taken = 0;
  let since = performance.now();
  while (heap.length > 0 && taken < PROMPT_HISTORY.scanRows) {
    if (performance.now() - since >= PROMPT_HISTORY.sliceMs) {
      await new Promise<void>((done) => { setImmediate(done); });
      since = performance.now();
    }
    const chat = heap[0]!;
    const hit = chat.buf[chat.next];
    if (hit) {
      chat.next += 1;
      taken += 1;
      if (!take(hit.parts!)) return;
    } else if (chat.more) {
      // The first page has no upper bound but the newest row itself: `row` starts above every rowid.
      const rows = page.all({ id: chat.id, ts: chat.ts, row: chat.row, upTo, n: PROMPT_HISTORY.pageRows }) as Row[];
      const last = rows[rows.length - 1];
      if (last) { chat.ts = last.ts; chat.row = last.row; }
      chat.more = rows.length === PROMPT_HISTORY.pageRows;
      chat.buf = rows.filter((r) => r.parts !== null);
      chat.next = 0;
    }
    if (chat.next >= chat.buf.length && !chat.more) {
      const tail = heap.pop()!;
      if (heap.length > 0) heap[0] = tail;
    }
    sink(heap, 0);
  }
}
