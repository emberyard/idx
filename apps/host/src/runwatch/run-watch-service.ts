import type { ChatAgentProc } from '@idx/protocol/schemas';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { EMPTY_RUN_LIST, buildRunList, noteSleep, runningOnMac, type RunFact, type RunFlag, type RunItem, type RunList, type RunResources } from '@idx/protocol/run-watch';
import type { PidResource } from './proc-resources.js';
import type { Db } from '../db/database.js';
import { rollupReady } from '../usage/usage-rollup.js';
import type { JobSnap } from '../sessions/background-jobs.js';

/** What the list needs to know about a chat; undefined from `chat()` = the chat is gone. */
export interface RunChat {
  title: string;
  projectId: string | null;
  projectName: string | null;
  archived: boolean;
  status: string;
  lastEventAt: number;
  lastActivityAt?: number | undefined;
  /** The chat is a Team Lead (`team_lead`) or the CEO (`ceo`); null = an ordinary chat. */
  lead: 'ceo' | 'team_lead' | null;
}

export interface RunWatchDeps {
  now: () => number;
  log: (m: string, e?: unknown) => void;
  /** The Labs switch `run.watch`. Off = an empty answer, nothing flagged, nothing deleted. */
  allowed: () => boolean;
  settings: () => { off: readonly string[]; limits: Readonly<Record<string, number>>; pause: boolean };
  /** Chats whose agent process the app holds now (the lifecycle list), with the process id and start when known. Bounded by what is live. */
  live: () => ReadonlyArray<{ id: string; pid?: number | undefined; startedAt?: number | undefined }>;
  /** One chat by id (O(1)); undefined = gone. */
  chat: (id: string) => RunChat | undefined;
  /** Background jobs and helpers the watcher holds (`BackgroundJobs.snapshot`). */
  jobs: () => readonly JobSnap[];
  /** Programs a chat started on its own (`ChatAgentsService.current`). */
  agents: () => readonly ChatAgentProc[];
  /** Workers that run now (`OrchestrationService.runningChildren`). */
  workers: (limit: number) => ReadonlyArray<{ childId: string; mainId: string; sessionId: string | null; task: string; startedAt: number }>;
  /** Tokens so far per chat id and per helper id; a missing entry = not reported. */
  tokens: (chatIds: readonly string[], helperChats: ReadonlySet<string>) => ReadonlyMap<string, ChatTokens>;
  alive: (pid: number) => boolean;
  /** ticket 1792: processor, memory and ports of these known pids (read-only). Absent = no figures. */
  resources?: ((pids: readonly number[]) => Promise<readonly PidResource[]>) | undefined;
  stopChat: (sessionId: string) => Promise<unknown>;
  stopTask: (sessionId: string, taskId: string) => Promise<unknown>;
  stopAgent: (sessionId: string, pid: number) => Promise<boolean>;
  stopWorker: (childId: string) => Promise<unknown>;
  clearJob: (taskId: string) => boolean;
  /** "Pause and ask" (opt-in): stop a chat's current turn. */
  pause: (sessionId: string) => Promise<unknown>;
  /** `running.changed`, already debounced here. */
  changed: (e: { at: number }) => void;
  /** A new no-owner or token-cap flag. */
  flagged: (e: { id: string; name: string; sessionId: string | null; projectId: string | null; flag: RunFlag }) => void;
  setInterval?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((t: unknown) => void) | undefined;
  setTimeout?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearTimeout?: ((t: unknown) => void) | undefined;
}

export interface ChatTokens { total: number | null; helpers: ReadonlyMap<string, number> }

const clip = (s: string, n: number): string => { const t = s.replace(/\s+/g, ' ').trim(); return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`; };
const NAME_MAX = 90;
/** A worker claimed a moment ago has no chat yet; after this it needs a live chat to count as alive (ms). */
const CLAIM_GRACE_MS = 2 * 60_000;

/**
 * IDX-1604: Run watch. ONE list of everything the app started that runs now, built only from what is live (the lifecycle's live chats, the job
 * watcher, the chat-agents scan, the worker table), never from all chats. Flags come from `@idx/protocol/run-watch` (rules only). It stops
 * nothing by itself; `stop` and `clear` run only on a person's or a coordinator's call. Off (Labs) = empty answers, no timers' work, rows kept.
 */
export class RunWatchService {
  private timer: unknown = null;
  private debounce: unknown = null;
  private cache: { at: number; list: RunList } | null = null;
  private lastTick: number | null = null;
  private asleep: ReadonlyArray<readonly [number, number]> = [];
  private clockBack = false;
  private readonly turnSince = new Map<string, number>();
  private readonly firstSeen = new Map<string, number>();
  private readonly lastPushed = new Map<string, number>();
  private active = new Set<string>();
  private lastSig = '';
  private resCache: { at: number; value: RunResources } | null = null;
  private tokenCache: { at: number; map: ReadonlyMap<string, ChatTokens> } | null = null;

  constructor(private readonly d: RunWatchDeps) {}

  start(): void {
    if (this.timer !== null) return;
    this.lastTick = this.d.now();
    this.timer = (this.d.setInterval ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); (t as { unref?: () => void }).unref?.(); return t; }))(() => { this.tick(); }, RUN_WATCH.tickMs);
  }

  stop(): void {
    if (this.timer !== null) (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = null;
    if (this.debounce !== null) (this.d.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>)))(this.debounce);
    this.debounce = null;
  }

  /** The answer, built now (at most once per `cacheMs`). Raises nothing. */
  list(): RunList {
    if (!this.d.allowed()) return { ...EMPTY_RUN_LIST, checkedAt: this.d.now() };
    const now = this.d.now();
    if (this.cache && now >= this.cache.at && now - this.cache.at < RUN_WATCH.cacheMs) return this.cache.list;
    return this.evaluate(false);
  }

  /** ticket 1792: processor, memory and listening ports of the known pids of the listed programs (only those pids; cached a few seconds). */
  async resources(): Promise<RunResources> {
    const now = this.d.now();
    if (this.resCache && now >= this.resCache.at && now - this.resCache.at < RUN_WATCH.view.resourcesCacheMs) return this.resCache.value;
    const items = this.d.allowed() ? runningOnMac(this.list().items).filter((i) => i.pid !== null) : [];
    let got: readonly PidResource[] = [];
    try { got = items.length > 0 && this.d.resources ? await this.d.resources(items.map((i) => i.pid!)) : []; } catch (err) { this.d.log('run watch resource look failed', err); }
    const byPid = new Map(got.map((g) => [g.pid, g]));
    const rows = items.flatMap((i) => { const g = byPid.get(i.pid!); return g ? [{ id: i.id, pid: g.pid, cpuPct: g.cpuPct, rssBytes: g.rssBytes, ports: g.ports, ...(g.open ? { open: g.open } : {}) }] : []; });
    const value = { at: now, rows };
    this.resCache = { at: now, value };
    return value;
  }

  /** The timer: note sleep, look again, raise what is new, tell the windows when the list moved. */
  tick(): void {
    try {
      const now = this.d.now();
      this.clockBack = this.lastTick !== null && now < this.lastTick;
      this.asleep = noteSleep(this.asleep, this.lastTick, now);
      this.lastTick = now;
      if (!this.d.allowed()) { this.active = new Set(); this.firstSeen.clear(); this.turnSince.clear(); this.cache = null; this.signal(''); return; }
      const list = this.evaluate(true);
      this.signal(list.items.map((i) => `${i.id}|${i.alive}|${i.turn ? 1 : 0}|${i.flags.map((f) => f.rule).join(',')}`).join(';'));
    } catch (err) { this.d.log('run watch check failed', err); }
  }

  /** Something that changes the list happened (a stop, a clear): look again soon and tell the windows. */
  poke(): void { this.cache = null; this.signal(null); }

  private signal(sig: string | null): void {
    if (sig !== null) { if (sig === this.lastSig) return; this.lastSig = sig; }
    if (this.debounce !== null) return;
    this.debounce = (this.d.setTimeout ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return t; }))(() => {
      this.debounce = null;
      try { this.d.changed({ at: this.d.now() }); } catch (err) { this.d.log('run watch change event failed', err); }
    }, RUN_WATCH.debounceMs);
  }

  private tokenMap(ids: readonly string[], helperChats: ReadonlySet<string>): ReadonlyMap<string, ChatTokens> {
    const now = this.d.now();
    if (this.tokenCache && now >= this.tokenCache.at && now - this.tokenCache.at < RUN_WATCH.tokenCacheMs) return this.tokenCache.map;
    let map: ReadonlyMap<string, ChatTokens> = new Map();
    try { map = this.d.tokens(ids, helperChats); } catch (err) { this.d.log('run watch token read failed', err); }
    this.tokenCache = { at: now, map };
    return map;
  }

  /** Gather the facts: only live things are looked at. */
  private gather(): RunFact[] {
    const now = this.d.now();
    const facts: RunFact[] = [];
    const chats = new Map<string, RunChat | undefined>();
    const chatOf = (id: string): RunChat | undefined => { if (!chats.has(id)) chats.set(id, this.d.chat(id)); return chats.get(id); };
    const live = this.d.live();
    const liveIds = new Set(live.map((c) => c.id));
    const workers = this.d.workers(RUN_WATCH.listMax);
    const jobs = this.d.jobs();
    const agents = this.d.agents().filter((a) => a.alive);

    const tokenIds = new Set<string>(liveIds);
    for (const w of workers) { if (w.sessionId) tokenIds.add(w.sessionId); }
    for (const j of jobs) tokenIds.add(j.sessionId);
    // Helper figures are only shown for a job that reports none of its own.
    const tokens = this.tokenMap([...tokenIds], new Set(jobs.filter((j) => j.tokens === null || j.tokens === undefined).map((j) => j.sessionId)));

    const parentOf = (sid: string | null): RunFact['parent'] => {
      if (sid === null) return 'none';
      const c = chatOf(sid);
      return c === undefined ? 'gone' : c.archived ? 'archived' : c.status === 'working' || liveIds.has(sid) ? 'alive' : 'idle';
    };
    const by = (sid: string | null): RunFact['startedBy'] => {
      const c = sid === null ? undefined : chatOf(sid);
      return { chatId: sid, chatName: c ? clip(c.title, NAME_MAX) : null, leadId: null, leadName: null, leadRole: null };
    };
    const proj = (sid: string | null): { projectId: string | null; project: string | null } => {
      const c = sid === null ? undefined : chatOf(sid);
      return { projectId: c?.projectId ?? null, project: c?.projectName ?? null };
    };

    // Workers first: their chat is listed as the Worker, not as a second row.
    const workerChats = new Set<string>();
    for (const w of workers) {
      if (w.sessionId) workerChats.add(w.sessionId);
      const c = w.sessionId ? chatOf(w.sessionId) : undefined;
      const lead = chatOf(w.mainId);
      const claimed = w.sessionId === null && now - w.startedAt < CLAIM_GRACE_MS;
      const aliveNow = claimed || (w.sessionId !== null && (liveIds.has(w.sessionId) || c?.status === 'working'));
      const lp = live.find((l) => l.id === w.sessionId);
      facts.push({
        id: `worker:${w.childId}`, kind: 'worker', name: clip(w.task, NAME_MAX), sessionId: w.sessionId,
        ...proj(w.sessionId ?? w.mainId),
        startedBy: { chatId: w.mainId, chatName: lead ? clip(lead.title, NAME_MAX) : null, leadId: w.mainId, leadName: lead ? clip(lead.title, NAME_MAX) : null, leadRole: lead?.lead ?? null },
        startedAt: w.startedAt, lastActivityAt: c ? Math.max(c.lastEventAt, c.lastActivityAt ?? 0) || null : null, activityObserved: c !== undefined,
        tokens: w.sessionId ? (tokens.get(w.sessionId)?.total ?? null) : null,
        parent: lead === undefined ? 'gone' : lead.archived ? 'archived' : 'alive',
        alive: aliveNow ? 'proven' : 'record', pid: lp?.pid ?? null, turn: c?.status === 'working', canStop: true, canClear: !aliveNow,
      });
    }

    // Chats: the agent process and the turn, one row each.
    const seenTurns = new Set<string>();
    for (const l of live) {
      if (workerChats.has(l.id)) continue;
      const c = chatOf(l.id);
      if (!c) continue;
      const turn = c.status === 'working';
      if (turn) { seenTurns.add(l.id); if (!this.turnSince.has(l.id)) this.turnSince.set(l.id, now); }
      facts.push({
        id: `chat:${l.id}`, kind: 'chat', name: clip(c.title, NAME_MAX), sessionId: l.id,
        projectId: c.projectId, project: c.projectName, startedBy: { chatId: null, chatName: null, leadId: null, leadName: null, leadRole: null },
        startedAt: turn ? (this.turnSince.get(l.id) ?? now) : (l.startedAt ?? null),
        lastActivityAt: Math.max(c.lastEventAt, c.lastActivityAt ?? 0) || null, activityObserved: true,
        tokens: tokens.get(l.id)?.total ?? null, parent: 'none', alive: l.pid === undefined || this.d.alive(l.pid) ? 'proven' : 'record',
        pid: l.pid ?? null, turn, canStop: true, canClear: false,
      });
    }
    for (const id of [...this.turnSince.keys()]) if (!seenTurns.has(id)) this.turnSince.delete(id);

    for (const j of jobs) {
      const kind = j.kind === 'detached' ? 'detached' : j.helper ? 'helper' : 'job';
      const helperTokens = j.tokens ?? tokens.get(j.sessionId)?.helpers.get(j.id) ?? null;
      facts.push({
        id: `task:${j.id}`, kind, name: clip(j.name, NAME_MAX), ...(j.role ? { role: j.role } : {}), sessionId: j.sessionId, ...proj(j.sessionId), startedBy: by(j.sessionId),
        startedAt: j.startedAt, lastActivityAt: j.seenAt, activityObserved: j.kind === 'sdk', tokens: helperTokens,
        parent: parentOf(j.sessionId), alive: j.proven ? 'proven' : 'record', pid: j.pid, turn: false, canStop: j.proven, canClear: !j.proven,
      });
    }

    for (const a of agents) {
      facts.push({
        id: `proc:${a.sessionId}:${a.pid}`, kind: a.kind === 'agent' ? 'agent' : 'detached', name: clip(a.name, NAME_MAX), ...(a.role ? { role: a.role } : {}), command: a.program, ...(a.folder ? { folder: a.folder } : {}), sessionId: a.sessionId, ...proj(a.sessionId), startedBy: by(a.sessionId),
        startedAt: a.startedAt, lastActivityAt: a.statusAt ?? null, activityObserved: a.statusAt !== undefined, tokens: null,
        parent: parentOf(a.sessionId), alive: this.d.alive(a.pid) ? 'proven' : 'record', pid: a.pid, turn: false, canStop: true, canClear: false,
      });
    }
    return facts;
  }

  private evaluate(raise: boolean): RunList {
    const now = this.d.now();
    const s = this.d.settings();
    const facts = this.gather();
    const input = { now, off: s.off, limits: s.limits, asleep: this.asleep, clockBack: this.clockBack, firstSeen: this.firstSeen };
    // First pass records when each flag was first seen, so `since` and the cooldown are real.
    const nowActive = new Set<string>();
    let list = buildRunList(facts, input, now);
    if (raise) {
      for (const it of list.items) for (const f of it.flags) nowActive.add(`${it.id}:${f.rule}`);
      for (const k of nowActive) if (!this.firstSeen.has(k)) this.firstSeen.set(k, now);
      for (const k of [...this.firstSeen.keys()]) if (!nowActive.has(k)) this.firstSeen.delete(k);
      list = buildRunList(facts, input, now);
    }
    if (raise) {
      for (const it of list.items) {
        for (const f of it.flags) {
          const key = `${it.id}:${f.rule}`;
          if (!RUN_WATCH.rules[f.rule].push || this.active.has(key)) continue;
          if (now - (this.lastPushed.get(key) ?? -Infinity) < RUN_WATCH.alertCooldownMs) continue;
          this.lastPushed.set(key, now);
          try { this.d.flagged({ id: it.id, name: it.name, sessionId: it.sessionId, projectId: it.projectId, flag: f }); } catch (err) { this.d.log('run watch flag failed', err); }
          if (f.rule === 'token' && s.pause && (it.kind === 'worker' || it.kind === 'chat') && it.sessionId) {
            this.d.log(`run watch: pausing ${it.id} at the token cap (opt-in)`);
            void this.d.pause(it.sessionId).catch((err: unknown) => { this.d.log('run watch pause failed', err); });
          }
        }
      }
      this.active = nowActive;
      for (const [k, at] of this.lastPushed) if (now - at > RUN_WATCH.alertCooldownMs * 6 && !nowActive.has(k)) this.lastPushed.delete(k);
    }
    this.cache = { at: now, list };
    return list;
  }

  private find(id: string): RunItem | undefined {
    this.cache = null;
    return this.evaluate(false).items.find((i) => i.id === id);
  }

  /** Stop one listed thing through the same path its own surface uses. False = it is not running (any more). */
  async stopItem(id: string): Promise<boolean> {
    if (!this.d.allowed()) return false;
    const it = this.find(id);
    if (!it || !it.canStop) return false;
    const rest = id.slice(id.indexOf(':') + 1);
    this.d.log(`run watch: stop ${it.kind} ${id}`);
    if (it.kind === 'worker') await this.d.stopWorker(rest);
    else if (it.kind === 'chat') await this.d.stopChat(it.sessionId!);
    else if (id.startsWith('task:')) await this.d.stopTask(it.sessionId!, rest);
    else if (id.startsWith('proc:') && it.pid !== null) { if (!(await this.d.stopAgent(it.sessionId!, it.pid))) return false; }
    else return false;
    this.poke();
    return true;
  }

  /** Remove a stale record only (a Leftover row). Never signals a process. Logged. */
  clearItem(id: string): boolean {
    if (!this.d.allowed()) return false;
    const it = this.find(id);
    if (!it || !it.canClear) return false;
    const rest = id.slice(id.indexOf(':') + 1);
    let ok = false;
    if (id.startsWith('task:')) ok = this.d.clearJob(rest);
    else if (id.startsWith('worker:')) { void this.d.stopWorker(rest).catch((err: unknown) => { this.d.log('run watch clear failed', err); }); ok = true; }
    this.d.log(`run watch: cleared stale record ${id} (${ok ? 'removed' : 'refused'})`);
    if (ok) this.poke();
    return ok;
  }
}

/**
 * Tokens so far per chat and per helper, from the per-reply usage record. Chat totals come from the usage rollup (a few rows per chat) once it is
 * complete; only helper rows of `helperChats` are summed from `usage_messages`. A rollup still filling = every reply is summed, as before.
 */
export function readTokens(db: Db, ids: readonly string[], helperChats: ReadonlySet<string> = new Set(ids)): Map<string, ChatTokens> {
  const out = new Map<string, { total: number | null; helpers: Map<string, number> }>();
  const rollup = rollupReady(db);
  const query = (sql: (marks: string) => string, list: readonly string[], add: (r: { chatId: string; helperId?: string | null; t: number; n: number }) => void): void => {
    for (let i = 0; i < list.length; i += RUN_WATCH.tokenChunk) {
      const chunk = list.slice(i, i + RUN_WATCH.tokenChunk);
      const rows = db.prepare(sql(chunk.map(() => '?').join(','))).all(...chunk) as Array<{ chatId: string; helperId?: string | null; t: number; n: number }>;
      // n = 0: every reply left the tokens unreported: not measured, never 0
      for (const r of rows) if (r.n !== 0) add(r);
    }
  };
  const chat = (id: string) => {
    const cur = out.get(id) ?? { total: null, helpers: new Map<string, number>() };
    out.set(id, cur);
    return cur;
  };
  const SUMS = 'COALESCE(SUM(in_tokens), 0) + COALESCE(SUM(out_tokens), 0) AS t, COUNT(in_tokens) + COUNT(out_tokens) AS n';
  if (rollup) {
    query((m) => `SELECT chat_key AS chatId, SUM(s_in) + SUM(s_out) AS t, SUM(n_in) + SUM(n_out) AS n FROM usage_rollup_chat WHERE chat_key IN (${m}) GROUP BY chat_key`, ids, (r) => { chat(r.chatId).total = r.t; });
  }
  query((m) => `SELECT chat_id AS chatId, helper_id AS helperId, ${SUMS} FROM usage_messages WHERE chat_id IN (${m})${rollup ? ' AND helper_id IS NOT NULL' : ''} GROUP BY chat_id, helper_id`,
    rollup ? ids.filter((id) => helperChats.has(id)) : ids, (r) => {
      const cur = chat(r.chatId);
      if (!rollup) cur.total = (cur.total ?? 0) + r.t;
      if (r.helperId) cur.helpers.set(r.helperId, (cur.helpers.get(r.helperId) ?? 0) + r.t);
    });
  return out;
}
