import { randomUUID } from 'node:crypto';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { MASTER_CHAT as M, WORK_PRIORITIES, WORK_STATES, type WorkPriority, type WorkState, type WorkUpdateKind } from '@idx/protocol/config-master';
import { NO_RUNNING, controlChatState, fullRunning, type ChatRunning } from '@idx/protocol/config-control';
import { childState } from '@idx/protocol/config-orchestration';
import type { MethodParams, Session, SessionSearchHit, WorkBy, WorkChatRef, WorkCounts, WorkCountsRow, WorkFindRow, WorkRow, WorkUpdate, WorkUpdates } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/** The part of a chat the work list reads. */
export type WorkSession = Pick<Session, 'id' | 'projectId' | 'title' | 'kind' | 'status' | 'archived' | 'createdAt' | 'lastEventAt'> & Partial<Pick<Session, 'model' | 'lastActivityAt' | 'role'>>;
/** Why a chat waits on the person: approve (a permission), answer (a question) or error (it ended in error). */
export type WorkNeed = 'approve' | 'answer' | 'error';

export interface WorkDeps {
  db: Db;
  now: () => number;
  log: (m: string, e?: unknown) => void;
  /** The Labs switch `master.chat`. Off = every method answers empty or NotEnabled, nothing is written, the rows stay. */
  allowed: () => boolean;
  /** The chat, or undefined when it is gone. */
  session: (id: string) => WorkSession | undefined;
  /** The host's own needs-you source: the attention items of kind permission / question / error, by chat (`AttentionService.list`). */
  needs: () => ReadonlyMap<string, WorkNeed>;
  /** Chats whose last turn ended with nothing pending and not yet looked at: the host's `done` attention item (the one behind the New reply mark and the phone's finished alert). */
  finished?: (() => ReadonlySet<string>) | undefined;
  /** The chats of a project (every project when undefined), archived ones left out: the source of the rows for chats that are on no work item. */
  chats?: ((projectId: string | null | undefined) => WorkSession[]) | undefined;
  /** What runs inside a chat right now: helpers (sub-agents, workers, detached agents) and background jobs, from the host's own counts. */
  busy?: ((sessionId: string) => ChatRunning) | undefined;
  /** One line of what a chat last did (`ChatResultReader`, rules only), or null. */
  did: (sessionId: string) => string | null;
  /** The chat full-text index (`ChatSearchIndex`, or its fallback scan). Hits of chats that are not IDX chats are dropped here. */
  searchChats: (query: string, projectId: string | undefined, limit: number) => SessionSearchHit[];
  /** Slice 4: the project is a chat with no project (a quick sandbox). Its items count under `projectId: null`. Absent = only items with no project id. */
  quick?: ((projectId: string) => boolean) | undefined;
  /** Folded `work.changed`. */
  changed: (e: { itemIds: string[]; at: number }) => void;
}

interface ItemRow {
  id: string; project_id: string | null; title: string; closed: number; priority: WorkPriority; priority_by: WorkBy; ticket: string | null; grp: string | null;
  created_at: number; updated_at: number; closed_at: number | null; created_by: WorkBy;
}
interface LinkRow { work_item_id: string; session_id: string; role: 'owner' | 'helper'; added_at: number }
interface UpdateRow { id: string; item_id: string; kind: WorkUpdateKind; at: number; project_id: string | null; session_id: string | null; title: string }

type ChatState = 'needs_you' | 'stuck' | 'working' | 'stopped' | 'idle';
const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1)).trimEnd()}…`);
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
const norm = (s: string | undefined | null): string | null => { const t = (s ?? '').trim(); return t === '' ? null : t; };
/** The one counting rule: `open` = not closed (the ones that need you are inside it), `needsYou` = needs_you, `done` = closed. */
const countOf = (rows: readonly WorkRow[]): WorkCounts => ({
  open: rows.filter((r) => !r.closed).length, needsYou: rows.filter((r) => r.state === 'needs_you').length, done: rows.filter((r) => r.closed).length,
});
const workingOf = (rows: readonly WorkRow[]): number => rows.filter((r) => !r.closed && (r.state === 'working' || r.state === 'stuck')).length;
/** IDX-1620: the chats of the working rows (the same rows `workingOf` counts), each once. */
const workingChatsOf = (rows: readonly WorkRow[]): string[] => [...new Set(rows.filter((r) => !r.closed && (r.state === 'working' || r.state === 'stuck')).flatMap((r) => r.chats.filter((c) => !c.missing && (c.state === 'working' || c.state === 'stuck')).map((c) => c.sessionId)))];
const stateRank = (s: WorkState): number => WORK_STATES.indexOf(s);
const prioRank = (p: WorkPriority): number => WORK_PRIORITIES.indexOf(p);

/**
 * IDX-1587: the work list. Items are rows in `work_items`, chats are linked through `work_item_chats`. The state of an item is NEVER stored:
 * every read derives it from the linked chats with the host's own sources (attention items for "waits on the person", the session status for
 * working, and the same stuck rule the orchestration board uses). The attention rule (`work.updates`) records an update only when an item
 * BECOMES needs_you, failed (a linked chat ended in error) or done (closed); a running, waiting-to-start, retrying or queued chat never does.
 * Updates are kept in `work_updates` (capped) and not in memory: the person comes back after the Mac was closed and the feed must still be
 * there. Rules only: no model, no process, no network. Off (Labs) = empty answers / NotEnabled, nothing written, rows kept.
 */
export class WorkService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  /** The kind each item was last seen in (null = no update-worthy state), so only a change records an update. */
  private kinds = new Map<string, WorkUpdateKind | null>();
  /** What each item looked like last time (state + who waits), so `work.changed` goes out only when it moved. */
  private looks = new Map<string, string>();
  private seeded = false;
  private pending = new Set<string>();
  /** IDX-1622: moves on every event that changes what the chat rows are made of (a chat's status or row, attention, a work write); the kept rows below are valid while it has not. */
  private rev = 0;
  private kept = new Map<string, { rev: number; at: number; rows: WorkRow[] }>();

  constructor(private readonly d: WorkDeps) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { this.tick(); }, M.tickMs);
    this.timer.unref?.();
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = null;
  }

  /** Look again (Stuck depends on the clock). Never throws. */
  tick(): void {
    try { this.sync(); } catch (err) { this.d.log('work list check failed', err); }
  }

  /** The host's broadcast tap: a status change or an attention change of a linked chat looks again. Cheap for every other event. */
  observe(event: string, payload: unknown): void {
    try {
      if (event === 'attention.changed') { this.rev++; this.sync(); return; }
      if (event === 'project.changed' || event === 'project.removed') { this.rev++; return; }
      if (event !== 'session.event') return;
      const p = payload as { sessionId?: string; event?: { type?: string } };
      // A streamed word changes nothing here; a stored message moves the chat's last activity, a status or row change moves its state, title or archive.
      if (p.event?.type === 'message' || p.event?.type === 'message_removed' || p.event?.type === 'message_returned') this.rev++;
      if (!p.sessionId || (p.event?.type !== 'status' && p.event?.type !== 'session')) return;
      this.rev++;
      if (!this.d.db.prepare('SELECT 1 FROM work_item_chats WHERE session_id = ? LIMIT 1').get(p.sessionId)) return;
      this.sync();
    } catch (err) {
      this.d.log('work list observe failed', err);
    }
  }

  private on(): boolean { return this.d.allowed(); }
  private need(): void { if (!this.on()) throw new RpcError(RpcErrorCode.Conflict, M.copy.notEnabled, { code: 'not_enabled' }); }

  // ── derivation ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  private chatState(s: WorkSession, need: WorkNeed | undefined, now: number): ChatState {
    if (s.archived) return 'idle';
    // IDX-1587: the one rule every tool uses (`controlChatState`): the chat's own turn, or a helper, Worker or job verifiably alive now.
    // Leftover and stale records never count. Only a working turn gone quiet reads Stuck (a work list word).
    const b = this.busyOf(s.id);
    const base = controlChatState(s.status, need !== undefined, b.helpers + b.jobs);
    if (base === 'working' && s.status === 'working' && childState({ queued: false, stopped: false, finished: null, status: 'working', lastEventAt: s.lastEventAt, now }) === 'stuck') return 'stuck';
    return base;
  }

  /** IDX-1587: the one count of what runs inside a chat (the CLI server reads it too, so every tool gives one state word). */
  runningOf(id: string): ChatRunning { return this.busyOf(id); }

  private busyOf(id: string): ChatRunning {
    try { return this.d.busy?.(id) ?? { ...NO_RUNNING }; } catch { return { ...NO_RUNNING }; }
  }

  private linksStmt: ReturnType<Db['prepare']> | undefined;
  private links(itemId: string): LinkRow[] {
    // IDX-1622: prepared once (a row of the list asks for its links, 200 rows, on every look).
    this.linksStmt ??= this.d.db.prepare("SELECT * FROM work_item_chats WHERE work_item_id = ? ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, added_at ASC, session_id ASC");
    return this.linksStmt.all(itemId) as LinkRow[];
  }

  private activityOf(s: WorkSession): number { return s.lastActivityAt ?? s.lastEventAt; }

  private ownerOf(s: WorkSession | undefined, sessionId: string): NonNullable<WorkRow['owner']> {
    return { sessionId, missing: !s, title: s ? s.title : null, kind: s ? s.kind : null, model: norm(s?.model) };
  }

  /** One row, state derived now. `needs` is the host's needs-you map taken once for the whole pass. */
  private row(item: ItemRow, needs: ReadonlyMap<string, WorkNeed>, now: number, withDid = true, fin: ReadonlySet<string> = new Set()): WorkRow {
    const links = this.links(item.id);
    const chats: WorkChatRef[] = [];
    let best: ChatState = 'idle';
    let why: WorkNeed | null = null;
    let last: number | null = null;
    let did: string | null = null;
    let ownerRef: NonNullable<WorkRow['owner']> | null = null;
    const running = { ...NO_RUNNING };
    for (const l of links) {
      const s = this.d.session(l.session_id);
      const st = s ? this.chatState(s, needs.get(l.session_id), now) : null;
      chats.push({ sessionId: l.session_id, role: l.role, addedAt: l.added_at, missing: !s, title: s ? s.title : null, state: st });
      if (l.role === 'owner') ownerRef = this.ownerOf(s, l.session_id);
      if (!s) continue;
      const busy = fullRunning(this.busyOf(l.session_id));
      running.helpers += busy.helpers; running.jobs += busy.jobs; running.leftover += busy.leftover; running.stale += busy.stale;
      const a = this.activityOf(s);
      if (last === null || a > last) last = a;
      if (st === 'needs_you' && best !== 'needs_you') { best = 'needs_you'; why = needs.get(l.session_id) ?? 'answer'; }
      else if (st === 'stuck' && best !== 'needs_you') best = 'stuck';
      else if (st === 'working' && best === 'idle') best = 'working';
    }
    // The line comes from the owner chat's latest finished answer, else the first linked chat that has one.
    if (withDid) for (const l of links) { if (this.d.session(l.session_id)) { did = this.didOf(l.session_id); if (did) break; } }
    const state: WorkState = item.closed ? 'done' : best === 'idle' ? 'open' : best;
    return {
      id: item.id, title: item.title, projectId: item.project_id, state, closed: item.closed === 1, priority: item.priority, priorityBy: item.priority_by,
      ticket: item.ticket, group: item.grp, createdAt: item.created_at, updatedAt: item.updated_at, closedAt: item.closed_at, createdBy: item.created_by,
      owner: ownerRef, chats, lastActivityAt: last, did, needs: state === 'needs_you' ? why : null,
      onList: true, running, newReply: ownerRef !== null && !ownerRef.missing && fin.has(ownerRef.sessionId) && state !== 'needs_you' && state !== 'working' && state !== 'stuck',
    };
  }

  private didOf(sessionId: string): string | null {
    try {
      const t = this.d.did(sessionId);
      return t ? clip(oneLine(t), M.limits.didChars) : null;
    } catch { return null; }
  }

  private items(projectId: string | null | undefined, includeDone = true): ItemRow[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (projectId === null) where.push('project_id IS NULL');
    else if (projectId !== undefined) { where.push('project_id = ?'); args.push(projectId); }
    if (!includeDone) where.push('closed = 0');
    return this.d.db.prepare(`SELECT * FROM work_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at ASC, id ASC`).all(...args) as ItemRow[];
  }

  private itemOf(id: string): ItemRow {
    const r = this.d.db.prepare('SELECT * FROM work_items WHERE id = ?').get(id) as ItemRow | undefined;
    if (!r) throw new RpcError(RpcErrorCode.NotFound, M.copy.notFound);
    return r;
  }

  private sorted(rows: WorkRow[]): WorkRow[] {
    return rows.sort((a, b) => stateRank(a.state) - stateRank(b.state) || prioRank(a.priority) - prioRank(b.priority) || (b.lastActivityAt ?? b.updatedAt) - (a.lastActivityAt ?? a.updatedAt) || a.id.localeCompare(b.id));
  }

  // ── reads ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  list(p: MethodParams<'work.list'> = {}): WorkRow[] {
    if (!this.on()) return [];
    const now = this.d.now();
    const needs = this.d.needs();
    const fin = this.fin();
    const scope = p.all === true ? undefined : p.projectId;
    const rows = this.items(scope, p.includeDone !== false).map((i) => this.row(i, needs, now, true, fin));
    if (p.withChats === true) rows.push(...this.activityRows(scope, needs, fin, now, p.exceptChatId));
    // The one costly part of a chat row (what it did: a read of its stored rows) is read only for the rows that are returned, never for every chat.
    const from = p.offset ?? 0;
    return this.sorted(rows).slice(from, from + (p.limit ?? M.limits.listDefault)).map((r) => (r.onList || r.did !== null ? r : { ...r, did: this.didOf(r.owner?.sessionId ?? '') }));
  }

  private fin(): ReadonlySet<string> {
    try { return this.d.finished?.() ?? new Set<string>(); } catch { return new Set<string>(); }
  }

  /**
   * The chats of a project that are on NO open work item but are working (or have helpers or jobs running), wait on the person, hold a reply nobody
   * looked at, or were active within `activeDays`: the master sees real work from the first second, whether or not anyone added an item. Never a
   * master chat (the asking one included), never a shell, never an archived chat.
   */
  private activityRows(scope: string | null | undefined, needs: ReadonlyMap<string, WorkNeed>, fin: ReadonlySet<string>, now: number, except?: string): WorkRow[] {
    // IDX-1622: several calls land together (the list, the counts, the project cards), each reading every chat. One kept answer serves them while no event
    // has changed its parts and not longer than `chatRowsKeepMs` (the clock matters: Stuck, and the active-days window).
    const key = `${scope === undefined ? '*' : scope}|${except ?? ''}`;
    const hit = this.kept.get(key);
    if (hit && hit.rev === this.rev && now - hit.at >= 0 && now - hit.at < M.chatRowsKeepMs) return hit.rows;
    const rev = this.rev;
    const rows = this.buildActivityRows(scope, needs, fin, now, except);
    if (this.rev === rev) { this.kept.set(key, { rev, at: now, rows }); while (this.kept.size > M.chatRowsKeepEntries) this.kept.delete(this.kept.keys().next().value!); }
    return rows;
  }

  private buildActivityRows(scope: string | null | undefined, needs: ReadonlyMap<string, WorkNeed>, fin: ReadonlySet<string>, now: number, except?: string): WorkRow[] {
    if (!this.d.chats || scope === null) return [];
    const onList = new Set((this.d.db.prepare('SELECT DISTINCT c.session_id AS id FROM work_item_chats c JOIN work_items i ON i.id = c.work_item_id WHERE i.closed = 0').all() as Array<{ id: string }>).map((r) => r.id));
    const since = now - M.activeDays * 24 * 60 * 60 * 1000;
    const out: WorkRow[] = [];
    for (const s of this.d.chats(scope)) {
      if (s.archived || s.kind === 'shell' || s.role === 'master' || s.id === except || onList.has(s.id)) continue;
      const st = this.chatState(s, needs.get(s.id), now);
      const fresh = fin.has(s.id) && st === 'idle';
      if (st === 'idle' && !fresh && this.activityOf(s) < since) continue;
      const busy = this.busyOf(s.id);
      const state: WorkState = st === 'idle' || st === 'stopped' ? 'open' : st;
      const last = this.activityOf(s);
      out.push({
        id: `chat:${s.id}`, title: s.title, projectId: s.projectId, state, closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null,
        createdAt: s.createdAt, updatedAt: last, closedAt: null, createdBy: 'person', owner: this.ownerOf(s, s.id),
        chats: [{ sessionId: s.id, role: 'owner', addedAt: s.createdAt, missing: false, title: s.title, state: st }],
        lastActivityAt: last, did: null, needs: state === 'needs_you' ? (needs.get(s.id) ?? 'answer') : null,
        onList: false, running: fullRunning(busy), newReply: fresh,
      });
    }
    return out;
  }

  /** The ONE count every surface calls. `open` = not closed (the ones that need you are inside it), `needsYou` = state needs_you, `done` = closed. */
  counts(p: MethodParams<'work.counts'> = {}): WorkCounts {
    if (!this.on()) return { open: 0, needsYou: 0, done: 0 };
    const now = this.d.now();
    const needs = this.d.needs();
    const fin = this.fin();
    const rows = this.items(p.projectId).map((i) => this.row(i, needs, now, false, fin));
    if (p.withChats === true) rows.push(...this.activityRows(p.projectId, needs, fin, now, p.exceptChatId));
    return countOf(rows);
  }

  /** Slice 4: the per-project counts of the Home cards, by the same rule as `counts` (one function, `countOf`). Chats with no project: always one row, `projectId: null`. */
  countsByProject(): WorkCountsRow[] {
    if (!this.on()) return [{ projectId: null, ...countOf([]), working: 0, workingChats: [] }];
    const now = this.d.now();
    const needs = this.d.needs();
    const groups = new Map<string | null, WorkRow[]>([[null, []]]);
    for (const i of this.items(undefined)) {
      const key = i.project_id !== null && this.d.quick?.(i.project_id) === true ? null : i.project_id;
      const list = groups.get(key) ?? [];
      list.push(this.row(i, needs, now));
      groups.set(key, list);
    }
    // The chats on no open item count too (the same rule as the project master's own count), per project, a chat of a quick sandbox under `null`.
    for (const r of this.activityRows(undefined, needs, this.fin(), now)) {
      const key = r.projectId !== null && this.d.quick?.(r.projectId) === true ? null : r.projectId;
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);
    }
    return [...groups].map(([projectId, rows]) => ({ projectId, ...countOf(rows), working: workingOf(rows), workingChats: workingChatsOf(rows) }));
  }

  /** Chats and items by words: item titles and tickets, plus the chat text index. Read-only. Chats with no item are included. */
  find(p: MethodParams<'work.find'>): WorkFindRow[] {
    if (!this.on()) return [];
    const q = p.query.trim();
    if (q.length < M.limits.queryMinChars) return [];
    const limit = p.limit ?? M.limits.findDefault;
    const now = this.d.now();
    const needs = this.d.needs();
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const scope = p.projectId;
    const out = new Map<string, WorkFindRow>();
    const base = (r: WorkRow, matchedOn: 'title' | 'text', hit?: SessionSearchHit): WorkFindRow => {
      const ex = hit ? this.excerpt(hit) : null;
      return { kind: 'item', ...r, matchedOn, excerpt: ex?.text ?? null, excerptAt: hit ? hit.ts : null, excerptSessionId: hit ? hit.sessionId : null, excerptMessageId: hit ? hit.messageId : null, matches: ex?.matches ?? [] };
    };
    // Chat text hits first (ranked), grouped by chat, best hit per chat.
    const bySession = new Map<string, SessionSearchHit>();
    for (const h of this.d.searchChats(q, scope === null ? undefined : scope, M.limits.chatHitsPerFind)) {
      if (h.outside || (h.source && h.source !== 'chat') || bySession.has(h.sessionId)) continue;
      bySession.set(h.sessionId, h);
    }
    const titleHits = new Set<string>();
    const itemsInScope = this.items(scope);
    for (const i of itemsInScope) {
      const hay = `${i.title} ${i.ticket ?? ''}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) titleHits.add(i.id);
    }
    const fin = this.fin();
    const itemRows = new Map(itemsInScope.map((i) => [i.id, this.row(i, needs, now, true, fin)] as const));
    // Title hits (items), carrying the best chat excerpt among their own chats.
    const titleRows = [...titleHits].map((id) => itemRows.get(id)!);
    for (const r of this.sorted(titleRows)) {
      const own = r.chats.map((c) => bySession.get(c.sessionId)).find((h) => h !== undefined);
      out.set(`i:${r.id}`, base(r, 'title', own));
    }
    // IDX-1587: a chat on no work item is also found by a word in its TITLE (before the chats found only by their text); a chat that matches both keeps its text excerpt.
    if (scope !== null && this.d.chats) {
      const onItem = new Set((this.d.db.prepare('SELECT DISTINCT session_id FROM work_item_chats').all() as Array<{ session_id: string }>).map((x) => x.session_id));
      for (const s of this.d.chats(scope)) {
        if (s.kind === 'shell' || onItem.has(s.id) || out.has(`c:${s.id}`)) continue;
        const hay = (s.title ?? '').toLowerCase();
        if (hay === '' || !words.every((w) => hay.includes(w))) continue;
        const hit = bySession.get(s.id);
        out.set(`c:${s.id}`, { ...this.chatRow(s, needs.get(s.id), now, hit), matchedOn: 'title' });
      }
    }
    for (const [sid, hit] of bySession) {
      const s = this.d.session(sid);
      if (!s) continue; // not an IDX chat any more: nothing to open
      if (out.has(`c:${sid}`)) continue;
      const linked = (this.d.db.prepare('SELECT work_item_id FROM work_item_chats WHERE session_id = ?').all(sid) as Array<{ work_item_id: string }>).map((x) => x.work_item_id);
      const rows = linked.map((id) => itemRows.get(id)).filter((r): r is WorkRow => r !== undefined);
      if (linked.length > 0 && rows.length === 0) continue; // linked only to items outside this project filter
      if (rows.length === 0) {
        if (scope === null) continue; // a chat always has a project; "no project" asks for items only
        out.set(`c:${sid}`, this.chatRow(s, needs.get(sid), now, hit));
      } else {
        for (const r of this.sorted(rows)) if (!out.has(`i:${r.id}`)) out.set(`i:${r.id}`, base(r, 'text', hit));
      }
    }
    return [...out.values()].slice(0, limit);
  }

  private excerpt(h: SessionSearchHit): { text: string; matches: Array<[number, number]> } {
    const flat = h.snippet.replace(/\s+/g, ' ');
    const text = clip(flat, M.limits.excerptChars);
    const matches = h.matches.filter(([s, l]) => s + l <= text.length && !(text.endsWith('…') && s + l > text.length - 1)) as Array<[number, number]>;
    return { text, matches };
  }

  private chatRow(s: WorkSession, need: WorkNeed | undefined, now: number, hit: SessionSearchHit | undefined): WorkFindRow {
    const st = this.chatState(s, need, now);
    const ex = hit ? this.excerpt(hit) : null;
    const last = this.activityOf(s);
    const state: WorkState = st === 'idle' || st === 'stopped' ? 'open' : st;
    return {
      kind: 'chat', id: null, title: s.title, projectId: s.projectId, state, closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null,
      createdAt: s.createdAt, updatedAt: last, closedAt: null, createdBy: 'person', owner: this.ownerOf(s, s.id),
      chats: [{ sessionId: s.id, role: 'owner', addedAt: s.createdAt, missing: false, title: s.title, state: st }],
      lastActivityAt: last, did: this.didOf(s.id), needs: state === 'needs_you' ? (need ?? 'answer') : null,
      onList: false, running: fullRunning(this.busyOf(s.id)), newReply: false,
      matchedOn: 'text', excerpt: ex?.text ?? null, excerptAt: hit?.ts ?? null, excerptSessionId: hit ? s.id : null, excerptMessageId: hit?.messageId ?? null, matches: ex?.matches ?? [],
    };
  }

  // ── writes ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  create(p: MethodParams<'work.create'>): WorkRow {
    this.need();
    const title = p.title.trim();
    if (!title) throw new RpcError(RpcErrorCode.InvalidParams, M.copy.titleBlank);
    const open = (this.d.db.prepare('SELECT COUNT(*) AS n FROM work_items WHERE closed = 0').get() as { n: number }).n;
    if (open >= M.limits.itemsMax) throw new RpcError(RpcErrorCode.Conflict, M.copy.tooMany);
    const owner = p.ownerChatId ? this.d.session(p.ownerChatId) : undefined;
    if (p.ownerChatId && !owner) throw new RpcError(RpcErrorCode.NotFound, M.copy.chatNotFound);
    // A chat owns one open item at a time. A second add for an owner that already has one is refused (never a second item, and never a result the
    // caller could treat as new: the tool path records an Undo that closes what it made). The app's own adoption of a worker is the only path that
    // makes an item for a fresh chat, and a fresh chat owns none.
    if (p.ownerChatId && this.d.db.prepare("SELECT 1 FROM work_item_chats c JOIN work_items i ON i.id = c.work_item_id WHERE c.session_id = ? AND c.role = 'owner' AND i.closed = 0 LIMIT 1").get(p.ownerChatId)) {
      throw new RpcError(RpcErrorCode.Conflict, M.copy.ownerHasItem, { code: 'owner_has_item' });
    }
    const by: WorkBy = p.by ?? 'person';
    const now = this.d.now();
    const id = randomUUID();
    const project = p.projectId !== undefined ? p.projectId : owner?.projectId ?? null;
    this.d.db.transaction(() => {
      this.d.db.prepare(`INSERT INTO work_items (id, project_id, title, closed, priority, priority_by, ticket, grp, created_at, updated_at, created_by) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, project, title, p.priority ?? 'normal', p.priority ? by : 'person', norm(p.ticket), norm(p.group), now, now, by);
      if (p.ownerChatId) this.d.db.prepare("INSERT INTO work_item_chats (work_item_id, session_id, role, added_at) VALUES (?, ?, 'owner', ?)").run(id, p.ownerChatId, now);
    })();
    return this.after(id, { silent: true });
  }

  update(p: MethodParams<'work.update'>): WorkRow {
    this.need();
    const item = this.itemOf(p.id);
    const by: WorkBy = p.by ?? 'person';
    const sets: string[] = [];
    const args: unknown[] = [];
    if (p.title !== undefined && p.title.trim() !== item.title) { sets.push('title = ?'); args.push(p.title.trim()); }
    if (p.priority !== undefined && (p.priority !== item.priority || by !== item.priority_by)) {
      sets.push('priority = ?', 'priority_by = ?'); args.push(p.priority, by);
    }
    if (p.ticket !== undefined && norm(p.ticket) !== item.ticket) { sets.push('ticket = ?'); args.push(norm(p.ticket)); }
    if (p.group !== undefined && norm(p.group) !== item.grp) { sets.push('grp = ?'); args.push(norm(p.group)); }
    const now = this.d.now();
    let closing = false;
    if (p.closed !== undefined && p.closed !== (item.closed === 1)) {
      sets.push('closed = ?', 'closed_at = ?'); args.push(p.closed ? 1 : 0, p.closed ? now : null);
      closing = p.closed;
    }
    if (sets.length > 0) {
      sets.push('updated_at = ?'); args.push(now, item.id);
      this.d.db.prepare(`UPDATE work_items SET ${sets.join(', ')} WHERE id = ?`).run(...args);
    }
    // Closing is the one change that counts as an update (state done); every other edit only resyncs quietly.
    return this.after(item.id, closing ? {} : { silent: true });
  }

  link(p: MethodParams<'work.link'>): WorkRow {
    this.need();
    const item = this.itemOf(p.id);
    if (!this.d.session(p.sessionId)) throw new RpcError(RpcErrorCode.NotFound, M.copy.chatNotFound);
    const role = p.role ?? 'helper';
    const now = this.d.now();
    const existing = this.d.db.prepare('SELECT role FROM work_item_chats WHERE work_item_id = ? AND session_id = ?').get(item.id, p.sessionId) as { role: string } | undefined;
    if (!existing && this.links(item.id).length >= M.limits.chatsPerItem) throw new RpcError(RpcErrorCode.Conflict, M.copy.tooManyChats);
    this.d.db.transaction(() => {
      // One owner per item: the previous owner becomes a helper.
      if (role === 'owner') this.d.db.prepare("UPDATE work_item_chats SET role = 'helper' WHERE work_item_id = ? AND role = 'owner' AND session_id != ?").run(item.id, p.sessionId);
      this.d.db.prepare(`INSERT INTO work_item_chats (work_item_id, session_id, role, added_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(work_item_id, session_id) DO UPDATE SET role = excluded.role`).run(item.id, p.sessionId, role, now);
      this.d.db.prepare('UPDATE work_items SET updated_at = ? WHERE id = ?').run(now, item.id);
    })();
    return this.after(item.id, { silent: true });
  }

  unlink(p: MethodParams<'work.unlink'>): WorkRow {
    this.need();
    const item = this.itemOf(p.id);
    this.d.db.prepare('DELETE FROM work_item_chats WHERE work_item_id = ? AND session_id = ?').run(item.id, p.sessionId);
    this.d.db.prepare('UPDATE work_items SET updated_at = ? WHERE id = ?').run(this.d.now(), item.id);
    return this.after(item.id, { silent: true });
  }

  /** One item as a row (a tool reads it to decide what it may change). */
  get(id: string): WorkRow {
    this.need();
    return this.row(this.itemOf(id), this.d.needs(), this.d.now(), true, this.fin());
  }

  /**
   * A worker a master chat started: the app adds its item (title = the task's first line, cut) and links the worker as owner, unless the master named
   * an existing item of the same project, which the worker then joins as owner. Never throws; a worker without an item is only a missing row.
   */
  adoptWorker(e: { sessionId: string; projectId: string; task: string; itemId?: string | null | undefined }): WorkRow | null {
    if (!this.on()) return null;
    try {
      // A named item must be open and in the worker's own project (never a no-project item). It never loses an owner it has: the worker takes the
      // owner place only when the item has none (or its owner chat is gone); otherwise it joins as a helper.
      const named = e.itemId ? this.d.db.prepare('SELECT * FROM work_items WHERE id = ? AND closed = 0').get(e.itemId) as ItemRow | undefined : undefined;
      if (named && named.project_id === e.projectId) {
        const owner = this.d.db.prepare("SELECT session_id FROM work_item_chats WHERE work_item_id = ? AND role = 'owner'").get(named.id) as { session_id: string } | undefined;
        const free = owner === undefined || this.d.session(owner.session_id) === undefined;
        return this.link({ id: named.id, sessionId: e.sessionId, role: free ? 'owner' : 'helper' });
      }
      const first = oneLine(e.task.split('\n').find((l) => l.trim() !== '') ?? e.task);
      return this.create({ title: clip(first, M.limits.titleChars) || e.task.slice(0, M.limits.titleChars), projectId: e.projectId, ownerChatId: e.sessionId, by: 'master' });
    } catch (err) {
      this.d.log('work item for a worker failed', err);
      return null;
    }
  }

  // ── the attention rule ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** What happened since `since` (exclusive), oldest first, chained into digest groups: updates closer than `digestWindowMs` to the one before share a group. */
  updates(p: MethodParams<'work.updates'>): WorkUpdates {
    const asOf = this.d.now();
    if (!this.on()) return { asOf, groups: [] };
    const where = ['at > ?'];
    const args: unknown[] = [p.since];
    if (p.projectId === null) where.push('project_id IS NULL');
    else if (p.projectId !== undefined) { where.push('project_id = ?'); args.push(p.projectId); }
    const rows = this.d.db.prepare(`SELECT * FROM work_updates WHERE ${where.join(' AND ')} ORDER BY at ASC, rowid ASC`).all(...args) as UpdateRow[];
    const groups: WorkUpdates['groups'] = [];
    for (const r of rows) {
      const u: WorkUpdate = { id: r.id, itemId: r.item_id, title: r.title, kind: r.kind, at: r.at, projectId: r.project_id, sessionId: r.session_id };
      const g = groups[groups.length - 1];
      if (g && u.at - g.to <= M.digestWindowMs) { g.updates.push(u); g.to = u.at; }
      else groups.push({ from: u.at, to: u.at, updates: [u] });
    }
    return { asOf, groups };
  }

  private kindOf(r: WorkRow, finished: ReadonlySet<string>): { kind: WorkUpdateKind | null; sessionId: string | null } {
    if (r.state === 'done') return { kind: 'done', sessionId: null };
    if (r.state !== 'needs_you') {
      // Ready for review: the owner chat finished its turn, nothing is pending and nothing is running. It never closes the item.
      const o = r.owner;
      const ownerChat = o && !o.missing ? r.chats.find((c) => c.sessionId === o.sessionId) : undefined;
      if (ownerChat && ownerChat.state === 'idle' && r.state !== 'working' && r.state !== 'stuck' && finished.has(ownerChat.sessionId)) return { kind: 'review', sessionId: ownerChat.sessionId };
      return { kind: null, sessionId: null };
    }
    const who = r.chats.find((c) => c.state === 'needs_you');
    return { kind: r.needs === 'error' ? 'failed' : 'needs_you', sessionId: who?.sessionId ?? null };
  }

  /**
   * Looks at every item once: records an update for each item that BECAME needs_you, failed or done, and folds a `work.changed` for each item
   * whose look moved. `silent` ids (an item just made, linked or edited by the caller) only update what was seen, they record nothing.
   * The first pass after start (or after the switch came back on) seeds what is already true and records nothing.
   */
  private sync(opts: { silent?: ReadonlySet<string> } = {}): void {
    this.rev++;
    if (!this.on()) { this.seeded = false; this.kinds.clear(); this.looks.clear(); return; }
    const now = this.d.now();
    const needs = this.d.needs();
    const finished = this.d.finished?.() ?? new Set<string>();
    const seeding = !this.seeded;
    const seen = new Set<string>();
    for (const item of this.items(undefined)) {
      seen.add(item.id);
      const row = this.row(item, needs, now, false);
      const { kind, sessionId } = this.kindOf(row, finished);
      const had = this.kinds.has(item.id);
      const before = this.kinds.get(item.id) ?? null;
      this.kinds.set(item.id, kind);
      if (!seeding && !opts.silent?.has(item.id) && kind !== null && (!had ? true : kind !== before)) this.record(row, kind, sessionId, now);
      const look = `${row.state}|${row.needs ?? ''}|${row.chats.map((c) => `${c.sessionId}:${c.state ?? 'x'}`).join(',')}|${row.title}|${row.priority}|${row.ticket ?? ''}|${row.group ?? ''}`;
      if (this.looks.get(item.id) !== look) { if (this.looks.has(item.id)) this.pending.add(item.id); this.looks.set(item.id, look); }
    }
    for (const id of [...this.kinds.keys()]) if (!seen.has(id)) { this.kinds.delete(id); this.looks.delete(id); }
    this.seeded = true;
    if (this.pending.size > 0) this.schedule();
  }

  private record(row: WorkRow, kind: WorkUpdateKind, sessionId: string | null, now: number): void {
    this.d.db.prepare('INSERT INTO work_updates (id, item_id, kind, at, project_id, session_id, title) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), row.id, kind, now, row.projectId, sessionId, row.title);
    this.d.db.prepare('DELETE FROM work_updates WHERE rowid NOT IN (SELECT rowid FROM work_updates ORDER BY at DESC, rowid DESC LIMIT ?)').run(M.updatesKeep);
    this.pending.add(row.id);
  }

  /** After a write: resync, announce the item, and return its row. */
  private after(id: string, opts: { silent?: boolean } = {}): WorkRow {
    this.rev++;
    this.pending.add(id);
    try { this.sync(opts.silent ? { silent: new Set([id]) } : {}); } catch (err) { this.d.log('work list sync failed', err); }
    this.schedule();
    const r = this.d.db.prepare('SELECT * FROM work_items WHERE id = ?').get(id) as ItemRow;
    return this.row(r, this.d.needs(), this.d.now(), true, this.fin());
  }

  /** At most one `work.changed` per debounce window. */
  private schedule(): void {
    if (this.debounce) return;
    this.debounce = setTimeout(() => { this.debounce = null; this.flush(); }, M.changedDebounceMs);
    this.debounce.unref?.();
  }

  /** Sends the folded `work.changed` now (also the timer's body). */
  flush(): void {
    if (this.debounce) { clearTimeout(this.debounce); this.debounce = null; }
    if (this.pending.size === 0) return;
    const itemIds = [...this.pending];
    this.pending.clear();
    try { this.d.changed({ itemIds, at: this.d.now() }); } catch (err) { this.d.log('work.changed failed', err); }
  }
}
