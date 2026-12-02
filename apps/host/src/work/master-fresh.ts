import { randomUUID } from 'node:crypto';
import { MASTER_CHAT as M } from '@idx/protocol/config-master';
import { MASTER_FRESH as F, type FreshBlock, type FreshReason } from '@idx/protocol/config-master-memory';
import { buildBrief, freshVerdict, type BriefAsk, type BriefDecision, type BriefMessage, type BriefWork } from '@idx/protocol/master-brief';
import type { Message, Session, WorkRow } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import type { AsksService } from './asks-service.js';

/**
 * IDX-1608: a coordinator chat (the CEO or a Team Lead) starts a NEW provider conversation by rule, inside the same chat. Rules only: the brief it is handed is built
 * from stored rows (`buildBrief`, a pure function); no model writes or summarises it, and the app makes no model call. The chat row, its id, its name, its Work column and
 * its whole history stay; one quiet divider row marks the switch and holds the brief exactly as it was handed over.
 *
 * When: at the end of a turn when the context share is over `MASTER_FRESH.contextShare`; before the next message when the person was away longer than `idleMs` and the share is over
 * `idleShare`; or on "Start fresh now". Never in the middle of a turn, never while a question of this chat or of one of its Workers waits, never for an ordinary chat, never for an
 * agent that cannot start a new conversation inside a chat (only Claude today).
 */
export interface FreshDeps {
  db: Db;
  now: () => number;
  log: (m: string, e?: unknown) => void;
  /** Labs `master.chat` AND `master.fresh` are On. Off = today's behaviour; nothing is written and no row is deleted. */
  allowed: () => boolean;
  scopeOf: (sessionId: string) => string | null;
  session: (id: string) => Session | undefined;
  messages: (sessionId: string, limit: number) => Message[];
  /** An approval or question card of this chat itself is open. */
  requestOpen: (sessionId: string) => boolean;
  /** A Worker of this coordinator waits on the person. */
  workerWaiting: (sessionId: string) => boolean;
  /** Stops the chat's agent and clears its provider conversation so the next message starts a new one (the chat stays). */
  startFresh: (sessionId: string) => Promise<void>;
  addRow: (sessionId: string, message: Message) => void;
  workList: (scope: string) => WorkRow[];
  asks: Pick<AsksService, 'openFor' | 'decisionsOf'>;
  /** Waits `ms` and runs `fn` (timers; a test passes its own). */
  schedule?: ((fn: () => void, ms: number) => void) | undefined;
  changed: () => void;
}

interface FreshRow { id: string; session_id: string; reason: FreshReason; created_at: number; notice_id: string; delivered_at: number | null; delivered_message_id: string | null }

const textOf = (m: Message): string => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export class MasterFresh {
  private readonly busy = new Set<string>();
  constructor(private readonly d: FreshDeps) {}

  private lastFresh(sessionId: string): FreshRow | undefined {
    return this.d.db.prepare('SELECT * FROM master_fresh WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(sessionId) as FreshRow | undefined;
  }

  /**
   * The chat's context share (0..1) from the agent's own report, or null when none was reported since the last fresh start. A reading older than
   * the last fresh start describes the old conversation and is ignored; unknown never triggers an automatic start.
   */
  share(sessionId: string): number | null {
    const since = this.lastFresh(sessionId)?.created_at ?? 0;
    const ms = this.d.messages(sessionId, F.brief.readMessages);
    for (let i = ms.length - 1; i >= 0; i--) {
      const m = ms[i]!;
      if (m.ts <= since) return null;
      const c = m.parts.find((p) => p.type === 'context');
      if (c && c.type === 'context' && Number.isFinite(c.percentage) && c.maxTokens > 0) return Math.max(0, c.percentage) / 100;
    }
    return null;
  }

  private input(id: string, manual: boolean): { verdict: ReturnType<typeof freshVerdict>; session: Session } | null {
    if (this.d.scopeOf(id) === null) return null;
    const session = this.d.session(id);
    if (!session || session.archived) return null;
    const verdict = freshVerdict({
      enabled: this.d.allowed(), kind: session.kind, share: this.share(id), now: this.d.now(),
      lastActivityAt: session.lastEventAt ?? session.lastActivityAt ?? null,
      working: session.status === 'working' || session.status === 'needs_you', requestOpen: this.d.requestOpen(id), workerWaiting: this.d.workerWaiting(id), manual,
    });
    return { verdict, session };
  }

  /** The brief as the new conversation would get it now. Pure over stored rows. */
  brief(id: string): string {
    const scope = this.d.scopeOf(id);
    const now = this.d.now();
    const rows = scope === null ? [] : this.d.workList(scope).filter((r) => !r.closed);
    const word = (r: WorkRow): string => (r.newReply && r.state !== 'needs_you' ? M.master.copy.newReply : M.copy.state[r.state]);
    const asWork = (r: WorkRow): BriefWork => ({ title: r.title, state: word(r), owner: r.owner && !r.owner.missing ? [r.owner.title, r.owner.kind].filter((x): x is string => !!x).join(', ') || null : null });
    const asks: BriefAsk[] = this.d.asks.openFor(id).map((a) => ({
      text: a.text, state: a.state === 'handed' ? 'handed' : 'open', askedAt: a.createdAt, repeatCount: a.repeatCount, handedTo: a.handed?.itemTitle ?? null,
    }));
    const keys = scope === null ? [] : scope === M.decisions.allKey ? [M.decisions.allKey] : [scope, M.decisions.allKey];
    const decisions: BriefDecision[] = keys.flatMap((k) => this.d.asks.decisionsOf(k)).map((x) => ({ text: x.text, who: x.who }));
    const messages: BriefMessage[] = [];
    for (const m of this.d.messages(id, F.brief.readMessages)) {
      if (m.parentToolUseId || (m.role !== 'user' && m.role !== 'assistant')) continue;
      const text = textOf(m);
      if (text === '' || text.startsWith('<system-reminder>')) continue;
      messages.push({ role: m.role, text, ts: m.ts });
    }
    return buildBrief({
      today: dayOf(now), now, work: rows.map(asWork), totalWork: rows.length, needs: rows.filter((r) => r.state === 'needs_you').map(asWork), asks, decisions, messages,
    });
  }

  private async begin(id: string, reason: FreshReason): Promise<void> {
    const now = this.d.now();
    await this.d.startFresh(id);
    const rowId = randomUUID();
    const noticeId = `fresh:${rowId}`;
    this.d.db.prepare('INSERT INTO master_fresh (id, session_id, reason, created_at, notice_id) VALUES (?, ?, ?, ?, ?)').run(rowId, id, reason, now, noticeId);
    this.d.addRow(id, this.notice(id, noticeId, now, reason, this.brief(id), false));
    this.d.changed();
  }

  private notice(sessionId: string, id: string, ts: number, reason: FreshReason, brief: string, delivered: boolean): Message {
    return { id, sessionId, role: 'system', ts, parts: [{ type: 'notice', kind: 'info', title: F.copy.dividerTitle, detail: brief, tone: 'info', fresh: { reason, at: ts, delivered } }] };
  }

  /** Starts fresh now when the rules allow it (automatic checks). Returns whether it did. Never throws into a send or a status change. */
  async maybeStart(id: string): Promise<boolean> {
    if (this.busy.has(id)) return false;
    this.busy.add(id);
    try {
      const x = this.input(id, false);
      if (!x || !x.verdict.fresh) return false;
      // One fresh start at a time: a start still waiting for its first message is not repeated.
      if (this.lastFresh(id)?.delivered_at === null) return false;
      await this.begin(id, x.verdict.reason);
      return true;
    } catch (err) {
      this.d.log(`fresh start of ${id} failed`, err);
      return false;
    } finally { this.busy.delete(id); }
  }

  /** The person's "Start fresh now". Answers why not instead of throwing. */
  async manual(id: string): Promise<{ started: boolean; reason?: FreshReason; why?: FreshBlock }> {
    if (this.busy.has(id)) return { started: false, why: 'turn' };
    this.busy.add(id);
    try {
      const x = this.input(id, true);
      if (!x) return { started: false, why: 'off' };
      if (!x.verdict.fresh) return { started: false, why: x.verdict.why };
      if (this.lastFresh(id)?.delivered_at === null) return { started: false, why: 'below' };
      await this.begin(id, 'manual');
      return { started: true, reason: 'manual' };
    } finally { this.busy.delete(id); }
  }

  /** A turn of a coordinator chat just ended: look again after the context figure had time to arrive. */
  turnEnded(id: string): void {
    if (this.d.scopeOf(id) === null || !this.d.allowed()) return;
    const run = (): void => { void this.maybeStart(id); };
    if (this.d.schedule) this.d.schedule(run, F.settleMs);
    else { const t = setTimeout(run, F.settleMs); t.unref?.(); }
  }

  /** Before a message is sent: the idle and share rules are checked here too (a missed end-of-turn check never skips a fresh start). */
  async beforeSend(id: string): Promise<void> {
    if (this.d.scopeOf(id) === null || !this.d.allowed()) return;
    await this.maybeStart(id);
  }

  /**
   * The brief waiting for this chat's next message, rebuilt now so it is current (the divider row is updated to the same text), or undefined.
   * `commit(messageId)` marks it handed over; call it once the send went through.
   */
  takeBrief(id: string): { text: string; commit: (messageId: string) => void } | undefined {
    if (this.d.scopeOf(id) === null) return undefined;
    const row = this.d.db.prepare('SELECT * FROM master_fresh WHERE session_id = ? AND delivered_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1').get(id) as FreshRow | undefined;
    if (!row) return undefined;
    const text = this.brief(id);
    this.d.addRow(id, this.notice(id, row.notice_id, row.created_at, row.reason, text, false));
    return {
      text,
      commit: (messageId: string) => {
        this.d.db.prepare('UPDATE master_fresh SET delivered_at = ?, delivered_message_id = ? WHERE id = ?').run(this.d.now(), messageId, row.id);
        this.d.addRow(id, this.notice(id, row.notice_id, row.created_at, row.reason, text, true));
        this.d.changed();
      },
    };
  }
}
