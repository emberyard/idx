import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { localDay } from '@idx/protocol/observability';
import type { Attention, HostSettings, SessionEvent, SessionStatus } from '@idx/protocol/schemas';
import { coverageOf, sessionTotals, spansToCsv, summarizeSpans, turnTimeline, waitInsights, type TimeInsights, type TimeSessionTotals, type TimeSpanRow, type TimeStatus, type TimeSummary } from '@idx/protocol/time-ledger';
import type { Db } from '../db/database.js';
import type { DiagHistory } from './history.js';
import { SpanMachine, type ChatFacts, type OpenSpan, type Presence } from './span-machine.js';

export interface TimeLedgerDeps {
  db: Db;
  now: () => number;
  /** The same switch as the usage ledger (`usageTracking`; absent = on). */
  settings: { get(): Pick<HostSettings, 'usageTracking'> };
  /** A chat's project, CLI, ticket key and status basis; undefined = not a chat the ledger counts (a plain shell, a deleted chat). */
  chat: (sessionId: string) => ChatFacts | undefined;
  windowProject?: ((windowId: string) => string | null) | undefined;
  /** Every chat's status now (seeded once at start, so a finished reply already on screen counts as review). */
  statuses?: (() => Array<{ id: string; status: SessionStatus }>) | undefined;
  /** The attention list now (re-opened after a restart or a resume). */
  attention?: (() => Attention[]) | undefined;
  /** IDX-732 P5: job and release history (the Diagnostics cards); optional so older wiring and tests compile. */
  history?: DiagHistory | undefined;
  exportDir: () => string;
  log: (msg: string, err?: unknown) => void;
  /** Tests: no timers. */
  timers?: boolean | undefined;
}

interface SpanDbRow {
  id: string; kind: TimeSpanRow['kind']; start_ts: number; end_ts: number | null; project_id: string | null; session_id: string | null;
  cli: string | null; ticket_key: string | null; window_id: string | null; basis: TimeSpanRow['basis']; cause: string | null; end_cause: string | null; closed_by_restart: number;
}

const toRow = (r: SpanDbRow): TimeSpanRow => ({
  id: r.id, kind: r.kind, start: r.start_ts, end: r.end_ts, projectId: r.project_id, sessionId: r.session_id, cli: r.cli, ticketKey: r.ticket_key,
  windowId: r.window_id, basis: r.basis, cause: r.cause, endCause: r.end_cause, closedByRestart: r.closed_by_restart === 1,
});

/**
 * IDX-732 time ledger: IDX's own time spans in `time_spans` (migration v33). The rules are `SpanMachine`; this service feeds it the
 * host's broadcasts (status, attention), the renderers' focus reports and desktop main's presence, writes what it says, keeps a
 * heartbeat on open spans, and on start closes what a crash left open at its last heartbeat (`closed_by_restart`) and records the
 * time IDX was not running as an "IDX closed" gap. Local only, ids and times. A write that fails is logged and dropped: the ledger
 * must never break a chat.
 */
export class TimeLedger {
  private readonly machine: SpanMachine;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private lastBeat = 0;
  private started = false;

  constructor(private readonly d: TimeLedgerDeps) {
    this.machine = new SpanMachine({
      newId: randomUUID,
      chat: (id) => this.facts(id),
      windowProject: (w) => { try { return d.windowProject?.(w) ?? null; } catch { return null; } },
      write: {
        open: (s) => this.guard(() => this.insert(s)),
        close: (id, end, endCause) => this.guard(() => { this.d.db.prepare('UPDATE time_spans SET end_ts = ?, end_cause = ?, hb_ts = ? WHERE id = ? AND end_ts IS NULL').run(end, endCause, end, id); }),
      },
    });
  }

  enabled(): boolean { return this.d.settings.get().usageTracking !== false; }

  /** Crash recovery, the "IDX closed" gap, the seed, then the tick / heartbeat timer. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const now = this.d.now();
    this.guard(() => this.recover(now));
    // Statuses only (a chat still Working from the last run is settled by the session service, whose status event then counts).
    try { for (const s of this.d.statuses?.() ?? []) this.machine.seed(s.id, s.status); } catch (err) { this.d.log('time ledger seed failed', err); }
    if (this.enabled()) this.feedAttention(now);
    else this.machine.stop(now);
    this.lastTick = now;
    this.beat(now);
    if (this.d.timers !== false) {
      this.timer = setInterval(() => { this.tick(); }, TIME_LEDGER.presenceTickMs);
      this.timer.unref?.();
    }
  }

  /** Every host broadcast passes here (start-host's tap). */
  observe(event: string, payload: unknown): void {
    try {
      if (event === 'session.event') {
        const p = payload as { sessionId: string; event: SessionEvent };
        const ev = p.event;
        if (ev.type === 'status' && this.facts(p.sessionId)) this.input((at) => this.machine.statusChange(p.sessionId, ev.status, at));
      } else if (event === 'attention.changed') {
        const items = (payload as { items: Attention[] }).items;
        this.input((at) => this.machine.attention(items, at));
      }
    } catch (err) {
      this.d.log('time ledger observe failed', err);
    }
  }

  focus(windowId: string, focused: boolean, sessionId: string | null): void { this.input((at) => this.machine.focusReport(windowId, focused, sessionId, at)); }

  presence(p: Omit<Presence, 'at'>): void { this.input((at) => this.machine.presenceReport({ ...p, at })); }

  notePhone(sessionId: string): void { this.machine.notePhone(sessionId, this.d.now()); }

  noteDismiss(sessionId: string): void { this.machine.noteDismiss(sessionId, this.d.now()); }

  /** The timer: idle crossing the limit, a stale presence, a frozen host (the Mac slept without saying so), the heartbeat. */
  tick(): void {
    const now = this.d.now();
    // A gap between ticks far longer than the interval = the host was frozen (the Mac slept). That stretch is "asleep", never yours or an agent's.
    if (this.lastTick > 0 && now - this.lastTick > TIME_LEDGER.presenceTickMs * 4) this.input(() => this.machine.frozen(this.lastTick, now));
    this.lastTick = now;
    this.input((at) => this.machine.tick(at));
    if (now - this.lastBeat >= TIME_LEDGER.heartbeatMs) this.beat(now);
  }

  status(): TimeStatus {
    const r = this.d.db.prepare('SELECT COUNT(*) AS n, MIN(start_ts) AS since, SUM(end_ts IS NULL) AS open FROM time_spans').get() as { n: number; since: number | null; open: number | null };
    return { enabled: this.enabled(), rows: r.n, since: r.since === null ? null : localDay(r.since), idleLimitMs: TIME_LEDGER.idleLimitMs, open: r.open ?? 0 };
  }

  summary(from: number, to: number): TimeSummary {
    const rows = (this.d.db.prepare('SELECT * FROM time_spans WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?) ORDER BY start_ts, id').all(to, from) as SpanDbRow[]).map(toRow);
    const since = (this.d.db.prepare('SELECT MIN(start_ts) AS s FROM time_spans').get() as { s: number | null }).s;
    return summarizeSpans(rows, { from, to, now: this.d.now(), since, enabled: this.enabled() });
  }

  /** IDX-732 P5: everything the Diagnostics history cards show for [from, to): turns, needs-you response times, jobs, releases, share of each day measured. */
  insights(from: number, to: number): TimeInsights {
    const now = this.d.now();
    const rows = (this.d.db.prepare('SELECT * FROM time_spans WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?) ORDER BY start_ts, id').all(to, from) as SpanDbRow[]).map(toRow);
    const open = (this.d.db.prepare('SELECT * FROM time_spans WHERE end_ts IS NULL AND kind = ?').all('wait') as SpanDbRow[]).map(toRow);
    const summary = this.summary(from, to);
    return {
      now, from, to, enabled: this.enabled(), since: summary.since,
      turns: turnTimeline(rows, now, TIME_LEDGER.insights.turnRows),
      waits: waitInsights([...rows.filter((r) => r.kind === 'wait' && r.end !== null), ...open], from, to, now),
      jobs: this.d.history?.jobs(TIME_LEDGER.insights.jobRows) ?? [],
      releases: this.d.history?.releases(TIME_LEDGER.insights.releaseRows) ?? [],
      coverage: coverageOf(summary),
    };
  }

  /** IDX-732 P5: desktop main reports a release or update step (the host stamps the time). */
  releaseEvent(kind: 'started' | 'found' | 'ready' | 'restart' | 'failed', version: string, detail?: string): void {
    this.d.history?.release(kind, version, detail, this.d.now());
  }

  session(sessionId: string): TimeSessionTotals {
    const rows = (this.d.db.prepare('SELECT * FROM time_spans WHERE session_id = ?').all(sessionId) as SpanDbRow[]).map(toRow);
    return sessionTotals(rows, this.d.now());
  }

  /** Deletes every span (recording stays as the switch has it); what is true now starts again as fresh spans. */
  reset(): number {
    const n = this.d.db.prepare('DELETE FROM time_spans').run().changes;
    this.d.history?.reset();
    const now = this.d.now();
    this.machine.forget(now);
    if (this.enabled()) this.feedAttention(now);
    return n;
  }

  /** Every span as JSON or CSV in the Downloads folder (raw column names). */
  export(format: 'json' | 'csv'): { path: string; rows: number } {
    const rows = this.d.db.prepare('SELECT * FROM time_spans ORDER BY start_ts, id').all() as Array<Record<string, unknown>>;
    const dir = this.d.exportDir();
    mkdirSync(dir, { recursive: true });
    const stamp = new Date(this.d.now()).toISOString().replace(/[:.]/g, '-').slice(0, TIME_LEDGER.exportStampChars);
    const path = join(dir, `${TIME_LEDGER.exportFilePrefix}-${stamp}.${format}`);
    const body = format === 'csv' ? spansToCsv(rows) : JSON.stringify({ schema: 1, exportedAt: this.d.now(), table: 'time_spans', idleLimitMs: TIME_LEDGER.idleLimitMs, rows }, null, 1);
    writeFileSync(path, body, { mode: DATA_PERMISSIONS.fileMode });
    return { path, rows: rows.length };
  }

  /** A graceful stop: open spans end now, the heartbeat is now (the next start writes the "IDX closed" gap from here). */
  close(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    const now = this.d.now();
    this.guard(() => { this.machine.shutdown(now); this.beat(now); });
  }

  /** Tests: what the machine has open. */
  snapshot(): ReturnType<SpanMachine['snapshot']> { return this.machine.snapshot(); }

  // ---- internals ----

  /** Runs an input after aligning the machine with the switch (off = stop and one `off` gap; back on = resume). */
  private input(fn: (at: number) => void): void {
    const at = this.d.now();
    try {
      const on = this.enabled();
      const running = this.machine.snapshot().running;
      if (!on && running) this.machine.stop(at);
      else if (on && !running) { this.machine.resume(at); this.feedAttention(at); }
      fn(at);
    } catch (err) {
      this.d.log('time ledger input failed', err);
    }
  }

  private feedAttention(at: number): void {
    try { const items = this.d.attention?.(); if (items) this.machine.attention(items, at); } catch (err) { this.d.log('time ledger attention seed failed', err); }
  }

  private recover(now: number): void {
    const db = this.d.db;
    const hb = (db.prepare('SELECT heartbeat_ts AS h FROM time_state WHERE id = 1').get() as { h: number | null } | undefined)?.h ?? null;
    const closed = db.prepare('UPDATE time_spans SET end_ts = MAX(start_ts, COALESCE(hb_ts, start_ts)), closed_by_restart = 1 WHERE end_ts IS NULL').run().changes;
    // ticket 1905: the newest span is looked for (it reads them all) only when there is no heartbeat.
    const lastAlive = hb ?? (db.prepare('SELECT MAX(end_ts) AS e FROM time_spans').get() as { e: number | null }).e;
    if (closed > 0) this.d.log(`time ledger: closed ${closed} span(s) left open by the last run at their last heartbeat`);
    if (lastAlive !== null && now - lastAlive >= TIME_LEDGER.closedGapMinMs) this.insert({ id: randomUUID(), kind: 'gap', start: lastAlive, basis: 'exact', cause: 'closed' }, now);
  }

  private beat(now: number): void {
    this.lastBeat = now;
    this.guard(() => {
      this.d.db.prepare('UPDATE time_spans SET hb_ts = ? WHERE end_ts IS NULL').run(now);
      this.d.db.prepare('UPDATE time_state SET heartbeat_ts = ? WHERE id = 1').run(now);
    });
  }

  /** One span; `end` given = written closed (a gap known only afterwards). */
  private insert(s: OpenSpan, end: number | null = null): void {
    this.d.db.prepare(`INSERT OR IGNORE INTO time_spans (id, kind, start_ts, end_ts, hb_ts, day, project_id, session_id, cli, ticket_key, window_id, basis, cause)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      s.id, s.kind, s.start, end, end ?? s.start, localDay(s.start), s.projectId ?? null, s.sessionId ?? null, s.cli ?? null, s.ticketKey ?? null, s.windowId ?? null, s.basis, s.cause ?? null);
  }

  private facts(sessionId: string): ChatFacts | undefined {
    try { return this.d.chat(sessionId); } catch { return undefined; }
  }

  private guard(write: () => void): void {
    try { write(); } catch (err) { this.d.log('time ledger write failed', err); }
  }
}
