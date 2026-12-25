import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_PERMISSIONS } from '@idx/protocol/config';
import { EVENT_FEED, type EventKind } from '@idx/protocol/config-event-feed';
import { parseFeed, summarizeDay, type DaySummary, type FeedEvent } from '@idx/protocol/event-feed';
import { localDay } from '@idx/protocol/observability';
import type { HostSettings } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { type CollectedRecords, type CollectedTools, EventReader } from './event-reader.js';

export interface EventFeedDeps {
  db: Db;
  now: () => number;
  /** The data folder; the files go in `<root>/events/`. */
  root: string;
  /** The usage ledger's switch (`usageTracking`; absent = on). */
  settings: { get(): Pick<HostSettings, 'usageTracking'> };
  /** The feature's Labs switch (absent = on). */
  labOn?: (() => boolean) | undefined;
  approvalsFile?: string | undefined;
  errorsFile?: string | undefined;
  log: (msg: string, err?: unknown) => void;
  /** Tests: no timer. */
  timers?: boolean | undefined;
}

export interface EventQuery {
  day?: string | undefined;
  since?: number | undefined;
  until?: number | undefined;
  kinds?: readonly EventKind[] | undefined;
  projectId?: string | undefined;
  chatId?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

export interface EventPage { on: boolean; events: FeedEvent[]; total: number; nextCursor: string | null; days: string[] }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** Local midnight of the day `ms` falls in. */
const startOfDay = (ms: number): number => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Local days from `from` to `to` inclusive (DST-safe: steps by calendar day). */
function daysBetween(from: number, to: number): string[] {
  const out: string[] = [];
  const d = new Date(startOfDay(from));
  while (d.getTime() <= to && out.length <= EVENT_FEED.tools.rangeMaxDays + 1) { out.push(localDay(d.getTime())); d.setDate(d.getDate() + 1); }
  return out;
}

/**
 * IDX-1716: the daily event files. Every `tickMs` (and before each tool answer) it asks `EventReader` for the lines of the last days and
 * appends to `<root>/events/<local day>.jsonl` the ones whose id that file does not hold yet. Append-only: a written line is never
 * changed or removed, and nothing here deletes a file. Crash-safe: a line is written whole with its newline; a torn last line (a crash
 * mid-write) is closed with a newline before the next append and skipped by every reader, and its event is written again in full.
 * Off (Record usage off, or the Labs switch off) = nothing is written, and when it comes back On it starts from that moment (the time
 * it was off is never filled in). The tools read the files themselves, so the file and the tools always agree.
 */
export class EventFeed {
  readonly dir: string;
  private readonly reader: EventReader;
  private readonly seen = new Map<string, Set<string>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private first: ReturnType<typeof setTimeout> | null = null;
  private passSavedAt = 0;
  private stopped = false;

  constructor(private readonly d: EventFeedDeps) {
    this.dir = join(d.root, EVENT_FEED.dir);
    this.reader = new EventReader({ db: d.db, approvalsFile: d.approvalsFile, errorsFile: d.errorsFile });
  }

  enabled(): boolean {
    if (this.d.settings.get().usageTracking === false) return false;
    try { return this.d.labOn?.() ?? true; } catch { return false; }
  }

  private warm = false;
  /** IDX-1900: when tool calls were last read over the whole window; null = the next pass does (nothing read yet, or the last pass did not finish). */
  private toolsFullAt: number | null = null;
  /** The newest stored message at each recent pass, oldest first: how far back the next pass reads. */
  private marks: Array<{ at: number; row: number }> = [];

  /** The first pass (a wider look back), then the timer. Call after the time ledger's own start (it closes what a crash left open). */
  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.d.timers === false) this.flush(EVENT_FEED.startLookbackDays);
    else {
      // ticket 1905: the wide first pass runs once the app is up; it held every start for up to two seconds.
      this.first = setTimeout(() => { this.first = null; this.pass(EVENT_FEED.startLookbackDays); }, EVENT_FEED.firstPassMs);
      this.first.unref?.();
      this.timer = setInterval(() => { this.pass(); }, EVENT_FEED.tickMs);
      this.timer.unref?.();
    }
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.first) { clearTimeout(this.first); this.first = null; }
    this.collecting = null;
    this.stopped = true;
    this.flush();
    this.savePass(this.d.now(), true);
  }

  /** The sliced read under way (one at a time; one asked for meanwhile is asked for again by the next pass). */
  private collecting: Generator<void, unknown> | null = null;

  /** Runs a sliced read a few milliseconds at a time, then hands its result on. */
  private drive<T>(it: Generator<void, T>, done: (r: T) => void): void {
    if (this.collecting || this.stopped) return;
    this.collecting = it;
    const step = (): void => {
      if (this.collecting !== it) return; // stopped
      try {
        const until = Date.now() + EVENT_FEED.collectBudgetMs;
        do {
          const r = it.next();
          if (!r.done) continue;
          this.collecting = null;
          done(r.value);
          return;
        } while (Date.now() < until);
      } catch (err) { this.collecting = null; this.d.log('event feed gathering failed', err); return; }
      setTimeout(step, EVENT_FEED.collectPauseMs).unref?.();
    };
    setTimeout(step, EVENT_FEED.collectPauseMs).unref?.();
  }

  /** A timer's pass (ticket 2007): the large sources are read in slices first, then the pass writes from what was read. */
  private pass(lookbackDays: number = EVENT_FEED.tickLookbackDays, tools?: CollectedTools): void {
    let range: { from: number; now: number } | null = null;
    try {
      const now = this.d.now();
      const from = this.rangeFrom(now, lookbackDays, tools);
      if (from !== null) range = { from, now };
    } catch (err) { this.d.log('event feed pass failed', err); return; }
    if (!range) { this.flush(lookbackDays, tools); return; }
    this.drive(this.reader.collectRecords(range.from, range.now + 1), (records) => { this.flush(lookbackDays, tools, records); });
  }

  /** The earliest time this pass looks at; null while the feed is off. */
  private rangeFrom(now: number, lookbackDays: number, got?: CollectedTools): number | null {
    const since = this.writableSince(now);
    if (since === null) return null;
    if (got) return Math.max(since, startOfDay(got.from));
    // ticket 1905: what the last run had written is not read again: a first pass goes back to a day before its last pass, not the whole look back.
    const before = this.warm ? null : this.lastPass();
    return Math.max(since, startOfDay(now - lookbackDays * DAY_MS), before === null ? 0 : startOfDay(before - DAY_MS));
  }

  /** The path of one day's file. */
  fileOf(day: string): string { return join(this.dir, `${day}${EVENT_FEED.fileExt}`); }

  /** Appends what is new. Returns how many lines were written. Never throws. */
  flush(lookbackDays: number = EVENT_FEED.tickLookbackDays, got?: CollectedTools, records?: CollectedRecords): number {
    try {
      const now = this.d.now();
      const from = this.rangeFrom(now, lookbackDays, got);
      if (from === null) return 0;
      const before = this.warm ? null : this.lastPass();
      const toolsFrom = before === null ? from : Math.max(from, before - EVENT_FEED.toolWindowMs);
      const byDay = new Map<string, string[]>();
      // Ticket 1851 / IDX-1900: the first pass reads every tool call of the look back, one pass in `toolFullMs` the last `toolWindowMs`, and every
      // other pass only the messages stored since the last one (with an overlap).
      const wide = lookbackDays > EVENT_FEED.tickLookbackDays;
      const fullAt = this.toolsFullAt;
      const top = this.reader.topRow();
      const cold = wide || !this.warm;
      const due = cold || fullAt === null || now - fullAt >= EVENT_FEED.toolFullMs || now < fullAt || this.marks.length === 0 || this.marks.some((m) => m.row > top);
      this.toolsFullAt = null; // until this pass is through
      // ticket 1905: with timers on, the whole window is never read in one go: it is gathered in slices, and the pass that has it all comes when it is ready.
      // Until then a pass reads only what was stored since the last one (nothing on the very first).
      const later = due && !got && this.d.timers !== false;
      const full = due && !later;
      const usable = this.marks.length > 0 && !this.marks.some((m) => m.row > top);
      const events = this.reader.read(from, now + 1, got ? got.from : cold ? toolsFrom : now - EVENT_FEED.toolWindowMs, full ? null : usable ? this.marks[0]!.row : top, got, records);
      if (later) this.drive(this.reader.collectTools(cold ? toolsFrom : now - EVENT_FEED.toolWindowMs, now + 1), (tools) => { this.pass(EVENT_FEED.tickLookbackDays, tools); });
      if (full || !usable) this.marks = [];
      this.marks.push({ at: now, row: got ? got.top : top });
      // Keep one mark at least the overlap old, and everything newer.
      while (this.marks.length > 1 && this.marks[1]!.at <= now - EVENT_FEED.toolOverlapMs) this.marks.shift();
      for (const { ms, event } of events) {
        const day = localDay(ms);
        const seen = this.seenOf(day);
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day)!.push(JSON.stringify(event));
      }
      let n = 0;
      let failed = false;
      for (const [day, lines] of byDay) {
        try {
          this.append(day, lines);
          n += lines.length;
        } catch (err) {
          // Not written: forget them so the next pass tries again (and reads the whole window for it).
          failed = true;
          const seen = this.seenOf(day);
          for (const l of lines) seen.delete((JSON.parse(l) as FeedEvent).id);
          this.d.log('event feed write failed', err);
        }
      }
      this.warm = true;
      if (!failed) { this.toolsFullAt = full ? now : fullAt; if (!later) this.savePass(now); }
      return n;
    } catch (err) {
      this.d.log('event feed pass failed', err);
      return 0;
    }
  }

  /** The lines of one day's file, in the order they were written (torn or foreign lines skipped). */
  readDay(day: string): FeedEvent[] {
    if (!DAY.test(day)) return [];
    const f = this.fileOf(day);
    if (!existsSync(f)) return [];
    try { return parseFeed(readFileSync(f, 'utf8')); } catch { return []; }
  }

  /** `idx_events`: the file lines for a day or a range, filtered, in file order, a page at a time. */
  events(q: EventQuery): EventPage {
    const now = this.d.now();
    if (!this.enabled()) return { on: false, events: [], total: 0, nextCursor: null, days: [] };
    this.flush();
    const until = q.until ?? now;
    const since = q.since ?? startOfDay(until);
    const days = q.day !== undefined ? [q.day] : daysBetween(since, until);
    const kinds = q.kinds && q.kinds.length > 0 ? new Set<string>(q.kinds) : null;
    const all: FeedEvent[] = [];
    for (const day of days) {
      for (const e of this.readDay(day)) {
        if (q.day === undefined) { const t = Date.parse(e.ts); if (!(t >= since && t < until)) continue; }
        if (kinds && !kinds.has(e.kind)) continue;
        if (q.projectId !== undefined && e.projectId !== q.projectId) continue;
        if (q.chatId !== undefined && e.chatId !== q.chatId) continue;
        all.push(e);
      }
    }
    const start = q.cursor !== undefined && /^\d+$/.test(q.cursor) ? Number(q.cursor) : 0;
    const limit = q.limit ?? EVENT_FEED.tools.limitDefault;
    const end = Math.min(start + limit, all.length);
    return { on: true, events: all.slice(start, end), total: all.length, nextCursor: end < all.length ? String(end) : null, days };
  }

  /** `idx_day_summary`: the numbers of one local day, from that day's file (optionally one project's lines). */
  summary(day: string, projectId?: string): DaySummary & { on: boolean } {
    if (!this.enabled()) return { on: false, ...summarizeDay(day, []) };
    this.flush();
    const lines = this.readDay(day).filter((e) => projectId === undefined || e.projectId === projectId);
    return { on: true, ...summarizeDay(day, lines) };
  }

  // ---- internals ----

  /** The earliest time the feed may write, or null while it is off. Kept in the settings table so a restart keeps it. */
  /** When the last run's last whole pass ended; null = never (or the clock went back). */
  private lastPass(): number | null {
    const v = Number((this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(EVENT_FEED.passKey) as { value: string } | undefined)?.value ?? 0);
    return v > 0 && v <= this.d.now() ? v : null;
  }

  private savePass(now: number, always = false): void {
    if (!this.warm || this.toolsFullAt === null || (!always && now - this.passSavedAt < EVENT_FEED.passSaveMs)) return;
    this.passSavedAt = now;
    this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(EVENT_FEED.passKey, String(now));
  }

  private writableSince(now: number): number | null {
    const db = this.d.db;
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(EVENT_FEED.sinceKey) as { value: string } | undefined;
    let stored: unknown;
    try { stored = row ? JSON.parse(row.value) : undefined; } catch { stored = undefined; }
    const put = (v: number | 'off'): void => { db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(EVENT_FEED.sinceKey, JSON.stringify(v)); };
    if (!this.enabled()) { if (stored !== 'off') put('off'); return null; }
    if (typeof stored === 'number') return stored;
    // First time on: what the records hold for the last few days. Back on after an Off: from now.
    const since = stored === 'off' ? now : startOfDay(now - EVENT_FEED.backfillDays * DAY_MS);
    put(since);
    return since;
  }

  private seenOf(day: string): Set<string> {
    let set = this.seen.get(day);
    if (!set) {
      set = new Set(this.readDay(day).map((e) => e.id));
      this.seen.set(day, set);
      // Bounded memory: keep the newest few days (an older day is read again from its file when needed).
      if (this.seen.size > EVENT_FEED.startLookbackDays + 2) {
        const oldest = [...this.seen.keys()].sort()[0]!;
        if (oldest !== day) this.seen.delete(oldest);
      }
    }
    return set;
  }

  private append(day: string, lines: string[]): void {
    mkdirSync(this.dir, { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    const f = this.fileOf(day);
    const lead = existsSync(f) && !endsWithNewline(f) ? '\n' : '';
    appendFileSync(f, `${lead}${lines.join('\n')}\n`, { mode: DATA_PERMISSIONS.fileMode });
  }
}

/** Whether a non-empty file's last byte is a newline (an empty file counts as ending cleanly). */
function endsWithNewline(path: string): boolean {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    if (size === 0) return true;
    const b = Buffer.alloc(1);
    readSync(fd, b, 0, 1, size - 1);
    return b[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
}
