import { CLI_MARK, INTERRUPT, LIMIT_CARD } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { LimitResume, PermissionMode, Session } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

const R = LIMIT_CARD.resume;
const W = LIMIT_CARD.copy.stopped;

interface Row {
  session_id: string; project_id: string; profile_id: string; kind: string; reset_at: number; text: string;
  state: LimitResume['state']; source: LimitResume['source']; tries: number; reason: string | null; since: number; sent_at: number | null;
}
const toItem = (r: Row): LimitResume => ({
  sessionId: r.session_id, projectId: r.project_id, profileId: r.profile_id, kind: r.kind, at: r.reset_at, state: r.state, source: r.source,
  tries: r.tries, ...(r.reason ? { reason: r.reason } : {}), since: r.since,
});

type ChatFacts = Pick<Session, 'id' | 'projectId' | 'profileId' | 'kind' | 'status' | 'archived'> & { permissionMode?: PermissionMode | undefined };

export interface LimitResumeDeps {
  db: Db;
  now: () => number;
  /** The chat, or undefined when it is gone. */
  session: (id: string) => ChatFacts | undefined;
  /** Ticket 1384: the chat's agent is known to be missing or broken on this Mac (unknown is false). */
  agentGone?: ((session: ChatFacts) => boolean) | undefined;
  /** Open approvals and questions of the chat. A chat that waits for one never continues by itself. */
  pendingApprovals: (id: string) => number;
  /** Sends the one line in the chat's own mode (never a mode change). */
  send: (sessionId: string, text: string) => Promise<unknown>;
  /** Settings ▸ General ▸ Continue chats when a usage limit resets (absent = on). */
  autoOn: () => boolean;
  /** ticket 1972: the chat's account bills per use. Nothing is sent there by itself; the person's own tick still works. */
  metered?: ((session: ChatFacts) => boolean) | undefined;
  /** The reset time the account's own usage report gives, when the limit notice had none. */
  resetFor?: ((profileId: string) => number | undefined) | undefined;
  /** ticket 1972: how many more agents the app may start on this Mac now (`Admission.free`). */
  roomFor?: (() => number) | undefined;
  changed: (items: LimitResume[]) => void;
  log: (message: string) => void;
}

/** What the session service hands over when a chat's turn hits a usage limit. */
export interface LimitHit {
  /** The reset time the CLI gave (ms), if any. */
  resetsAt?: number | undefined;
  /** When the limit notice was written. Only a fresh one arms anything. */
  ts: number;
  /** The line to send at the reset: Continue, or the person's own prompt when the CLI refused it before answering. */
  text?: string | undefined;
}

const cliName = (kind: string): string => CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;

/**
 * Ticket 800, IDX-897: continue a chat once when its account's usage limit resets, even after the app was closed. Each chat's wait is a
 * row in `limit_resumes` (migration v57), so a restart keeps it and `start()` re-arms it. A check every `checkMs` (and once at start)
 * sends what is due, so a reset that passed while the Mac slept continues on wake. Once only: the row is moved from `waiting` to `sent` in
 * the database BEFORE the line is sent, so two checks, two hosts or a restart can never send it twice (a crash in between sends nothing:
 * at most once, never twice). The line goes through the normal send, in the chat's own mode: nothing is approved, no mode changes.
 * A continue that hits the limit again waits for the new reset, up to `maxTries`; then, or when the reset passed too long ago, the chat
 * waits for an approval, or moved to another account, the row stops and says why.
 */
export class LimitResumeService {
  private timer: ReturnType<typeof setInterval> | null = null;

  /** When this host began: a reset that passed while it ran was slept through, not missed. */
  private readonly startedAt: number;

  constructor(private readonly d: LimitResumeDeps) { this.startedAt = d.now(); }

  list(): LimitResume[] {
    return (this.d.db.prepare('SELECT * FROM limit_resumes ORDER BY reset_at ASC, session_id ASC').all() as Row[]).map(toItem);
  }

  private row(sessionId: string): Row | undefined {
    return this.d.db.prepare('SELECT * FROM limit_resumes WHERE session_id = ?').get(sessionId) as Row | undefined;
  }

  private validAt(at: number): boolean {
    const wait = at - this.d.now();
    return Number.isFinite(wait) && wait > 0 && wait <= R.maxAheadMs;
  }

  private waitingCount(except: string): number {
    return (this.d.db.prepare("SELECT COUNT(*) AS n FROM limit_resumes WHERE state = 'waiting' AND session_id != ?").get(except) as { n: number }).n;
  }

  private put(s: ChatFacts, at: number, source: LimitResume['source'], text: string, tries: number): void {
    this.d.db.prepare(`INSERT INTO limit_resumes (session_id, project_id, profile_id, kind, reset_at, text, state, source, tries, reason, since, sent_at)
      VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?, NULL, ?, NULL)
      ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, profile_id = excluded.profile_id, kind = excluded.kind,
        reset_at = excluded.reset_at, text = excluded.text, state = 'waiting', source = excluded.source, tries = excluded.tries, reason = NULL,
        since = excluded.since, sent_at = NULL`)
      .run(s.id, s.projectId, s.profileId, s.kind, at, text, source, tries, this.d.now());
  }

  private stopRow(sessionId: string, reason: string): void {
    this.d.db.prepare("UPDATE limit_resumes SET state = 'stopped', reason = ? WHERE session_id = ?").run(reason, sessionId);
    this.d.log(`limit resume ${sessionId}: stopped (${reason})`);
  }

  private drop(sessionId: string): boolean {
    return this.d.db.prepare('DELETE FROM limit_resumes WHERE session_id = ?').run(sessionId).changes > 0;
  }

  private emit(): LimitResume[] {
    const items = this.list();
    this.d.changed(items);
    return items;
  }

  /** The person's tick on the chat: continue once at `at`. Replaces any earlier wait for the chat. Works in every mode. */
  arm(sessionId: string, at: number): LimitResume {
    const s = this.d.session(sessionId);
    if (!s || s.archived) throw new RpcError(RpcErrorCode.NotFound, 'That chat is not here any more');
    if (!this.validAt(at)) throw new RpcError(RpcErrorCode.InvalidParams, 'That reset time cannot be used');
    if (this.waitingCount(sessionId) >= R.maxPending) throw new RpcError(RpcErrorCode.Conflict, 'Too many chats set to continue');
    const old = this.row(sessionId);
    this.put(s, at, 'you', old?.text ?? INTERRUPT.continuePrompt, old?.state === 'sent' ? old.tries : 0);
    this.emit();
    return toItem(this.row(sessionId)!);
  }

  /** ticket 1993: a restart held the chat for its account's limit: wait for the reset, as a limit hit would. Never replaces a row. */
  armHeld(sessionId: string, at: number): void {
    const s = this.d.session(sessionId);
    if (!s || s.archived || this.row(sessionId) || !this.validAt(at) || this.waitingCount(sessionId) >= R.maxPending) return;
    this.put(s, at, 'auto', INTERRUPT.continuePrompt, 0);
    this.d.log(`limit resume ${sessionId}: armed after a restart for ${new Date(at).toISOString()}`);
    this.emit();
  }

  /**
   * ticket 1993: ends a waiting continue because the chat is being carried on now, or its restart mark was dismissed (`only` = a wait the app
   * set itself; the person's own tick stays). Returns how to put it back, for a carry-on that delivered nothing.
   */
  takeWaiting(sessionId: string, only?: 'auto'): (() => void) | undefined {
    const r = this.row(sessionId);
    if (r?.state !== 'waiting' || (only !== undefined && r.source !== only)) return undefined;
    this.drop(sessionId);
    this.emit();
    return () => {
      const s = this.d.session(sessionId);
      if (!s || s.archived || this.row(sessionId)) return; // a newer wait (the limit was hit again) stays
      this.put(s, r.reset_at, r.source, r.text, r.tries);
      this.emit();
    };
  }

  /** ticket 1993: this host has already sent the chat its continue at the reset (so nothing else carries it on too). */
  sentSinceStart(sessionId: string): boolean {
    const r = this.row(sessionId);
    return r?.state === 'sent' && (r.sent_at ?? 0) >= this.startedAt;
  }

  /** Cancel: the chat does not continue by itself (Undo of the tick, or Cancel on the waiting line). */
  clear(sessionId: string): void {
    if (this.drop(sessionId)) this.emit();
  }

  /** A chat's turn hit a usage limit (a `limit` notice with status rejected). */
  limitHit(sessionId: string, hit: LimitHit): number | undefined {
    this.noteHit(sessionId, hit);
    const r = this.row(sessionId);
    return r?.state === 'waiting' ? r.reset_at : undefined;
  }

  private noteHit(sessionId: string, hit: LimitHit): void {
    const now = this.d.now();
    if (now - hit.ts > R.freshMs) return;
    const s = this.d.session(sessionId);
    if (!s || s.archived) return;
    const at = hit.resetsAt !== undefined && hit.resetsAt > now ? hit.resetsAt : this.d.resetFor?.(s.profileId);
    const old = this.row(sessionId);
    if (old?.state === 'sent') {
      // The continue itself hit the limit again: read the new reset and wait again, up to the cap.
      if (old.tries >= R.maxTries) this.stopRow(sessionId, W.tries(old.tries));
      else if (at === undefined || !this.validAt(at)) this.stopRow(sessionId, W.noTime(cliName(s.kind)));
      else this.put(s, at, old.source, old.text, old.tries);
      this.emit();
      return;
    }
    if (old?.state === 'waiting') {
      if (at !== undefined && this.validAt(at) && at !== old.reset_at) { this.put(s, at, old.source, old.text, old.tries); this.emit(); }
      return;
    }
    if (!this.d.autoOn() || this.d.metered?.(s)) return;
    if (at === undefined || !this.validAt(at)) return;
    if (this.waitingCount(sessionId) >= R.maxPending) { this.d.log(`limit resume ${sessionId}: not armed, too many chats waiting`); return; }
    this.put(s, at, 'auto', hit.text?.trim() ? hit.text : INTERRUPT.continuePrompt, 0);
    this.d.log(`limit resume ${sessionId}: armed for ${new Date(at).toISOString()}`);
    this.emit();
  }

  /**
   * A turn started in the chat. A wait (or a stopped line) the person did not start themselves goes: they took over. The host's own
   * continue is `sent` by then and is kept, so a limit it hits again counts as a retry.
   */
  turnStarted(sessionId: string): void {
    const old = this.row(sessionId);
    if (old && old.state !== 'sent' && this.drop(sessionId)) this.emit();
  }

  /** A chat was archived or removed: its wait goes with it. */
  forget(sessionId: string): void {
    if (this.drop(sessionId)) this.emit();
  }

  private readonly early = new Set<string>();

  /** ticket 1972: continues on their way, for the machine-wide count. */
  private readonly sending = new Set<string>();

  running(): string[] { return [...this.sending]; }

  /**
   * ticket 1864: the account has room before the reset time (a manual limit reset). Its waiting chats are due now; the same checks as at the
   * reset apply. Once per chat and reset time, so a reading that is wrong cannot send the line again and again.
   */
  roomAgain(profileId: string): string[] {
    const rows = this.d.db.prepare("SELECT * FROM limit_resumes WHERE state = 'waiting' AND profile_id = ?").all(profileId) as Row[];
    let due = false;
    for (const r of rows) {
      const key = `${r.session_id}:${r.reset_at}`;
      if (this.early.has(key)) continue;
      this.early.add(key);
      due = true;
      this.d.db.prepare('UPDATE limit_resumes SET reset_at = ? WHERE session_id = ?').run(Math.min(r.reset_at, this.d.now() - R.graceMs), r.session_id);
    }
    return due ? this.tick() : [];
  }

  /** Send every continue that is due. Returns the chats it sent to. */
  tick(): string[] {
    const now = this.d.now();
    let changed = false;
    // A sent continue that did not hit the limit again within `freshMs` went through: its row is done.
    if (this.d.db.prepare("DELETE FROM limit_resumes WHERE state = 'sent' AND sent_at < ?").run(now - R.freshMs).changes > 0) changed = true;
    const due = this.d.db.prepare("SELECT * FROM limit_resumes WHERE state = 'waiting' AND reset_at <= ? ORDER BY reset_at ASC").all(now - R.graceMs) as Row[];
    const sent: string[] = [];
    // ticket 1972: a few per check, oldest reset first, as this Mac has room. The rest stay waiting for the next check.
    let room: number | undefined;
    for (const r of due) {
      if (room !== undefined && sent.length >= room) break;
      changed = true;
      const s = this.d.session(r.session_id);
      if (!s || s.archived) { this.drop(r.session_id); continue; }
      // Asleep: sent at the first check after wake, however late. Only a reset long past when the app was opened is not.
      if (this.startedAt - r.reset_at > R.maxOverdueMs) { this.stopRow(r.session_id, W.overdue); continue; }
      if (s.profileId !== r.profile_id) { this.stopRow(r.session_id, W.moved); continue; }
      if (this.d.agentGone?.(s)) { this.stopRow(r.session_id, W.agentGone); continue; }
      if (r.source === 'auto' && this.d.metered?.(s)) { this.stopRow(r.session_id, W.metered); continue; }
      if (s.status === 'needs_you' || this.d.pendingApprovals(s.id) > 0) { this.stopRow(r.session_id, W.approval); continue; }
      if (s.status === 'working') { this.drop(r.session_id); continue; }
      room ??= Math.min(R.perCheck, this.d.roomFor?.() ?? R.perCheck);
      if (room <= 0) break;
      // Claim first: only the check that moves the row from waiting to sent sends the line.
      const claim = this.d.db.prepare("UPDATE limit_resumes SET state = 'sent', sent_at = ?, tries = tries + 1 WHERE session_id = ? AND state = 'waiting' AND reset_at = ?")
        .run(now, r.session_id, r.reset_at);
      if (claim.changes !== 1) continue;
      sent.push(r.session_id);
      this.d.log(`limit resume ${r.session_id}: sending at the reset (try ${r.tries + 1})`);
      this.sending.add(r.session_id);
      void this.d.send(r.session_id, r.text).catch((e: unknown) => {
        this.d.log(`limit resume ${r.session_id}: send failed: ${e instanceof Error ? e.message : String(e)}`);
        this.stopRow(r.session_id, W.sendFailed);
        this.emit();
      }).finally(() => this.sending.delete(r.session_id));
    }
    if (changed) this.emit();
    return sent;
  }

  /** Re-arm at host start (a reset that passed while closed is sent now, within `maxOverdueMs`), then check on a timer. */
  start(): void {
    try { this.tick(); } catch (e) { this.d.log(`limit resume: first check failed: ${(e as Error).message}`); }
    if (this.timer) return;
    this.timer = setInterval(() => { try { this.tick(); } catch { /* the next check retries */ } }, R.checkMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Old name kept for the router's type. */
export type ResumeAtReset = Pick<LimitResumeService, 'list' | 'arm' | 'clear'>;
