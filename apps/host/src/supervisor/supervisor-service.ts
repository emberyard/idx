import { SUPERVISOR, type SupervisorRuleId } from '@idx/protocol/config-supervisor';
import { superviseChat, type SupervisorChat, type SupervisorFlag, type SupervisorList, type SupervisorStuck } from '@idx/protocol/supervisor';
import type { Message } from '@idx/protocol/schemas';
import type { Log } from '../context.js';

/** What the service needs to know about a chat to look at it. */
export interface SupervisedChat { id: string; kind?: string | undefined; status: string; lastEventAt: number; who: string; /** False = judged from output (no quiet clock). */ exact?: boolean | undefined }

export interface SupervisorDeps {
  now: () => number;
  log: Log;
  /** The Labs switch "Supervisor": Off = nothing is watched or listed (and nothing is deleted). */
  allowed: () => boolean;
  /** Chats that could be watched (not archived, not plain shells). */
  chats: () => SupervisedChat[];
  /** The newest rows of a chat, oldest first. */
  messages: (id: string, limit: number) => Message[];
  /** IDX-1519: the whole chat's corrected cost from the usage ledger (undefined = the ledger has none). */
  chatCost?: (id: string) => number | null | undefined;
  /** Ticket 1998: the same figure for the timer, without holding the thread (it may be one tick old). */
  chatCostSoon?: (id: string) => number | null | undefined;
  settings: () => { off: readonly string[]; limits: Readonly<Record<string, number>>; budgetUsd: number | null };
  /** Project and chat names for a chat; null = gone (no flag listed). */
  names: (id: string) => { project: string; chat: string } | null;
  /** The time ledger's totals for a chat (ms); null = not recorded. */
  time: (id: string) => { agentMs: number; waitMs: number } | null;
  /** A flag that was not there on the previous check (the host's own broadcast and the phone alert). */
  raised: (flag: SupervisorFlag) => void;
  /** The silent chats changed (the whole list each time). */
  stuck?: (now: SupervisorStuck) => void;
}

/**
 * ticket 506: the supervisor, first slice. Looks at each working chat every `SUPERVISOR.tickMs` with the rules in `@idx/protocol/supervisor`,
 * keeps the result for Diagnostics (`list()`), and calls `raised` once for every flag that was not on the previous check and has not
 * been raised for that chat and rule within `SUPERVISOR.alertCooldownMs`. Read-only: it stops nothing, sends nothing to a chat and
 * writes nothing but its own memory. A failure while looking at one chat is logged and skipped.
 */
export class SupervisorService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private active = new Set<string>();
  private readonly lastRaised = new Map<string, number>();
  private cache: SupervisorList = { enabled: true, watching: 0, checkedAt: null, chats: [] };
  private lastTick: number | null = null;
  private awakeSince = 0;
  /** "Wait": chats not to be called silent until then. */
  private readonly waitUntil = new Map<string, number>();
  private saidStuck = '';

  constructor(private readonly d: SupervisorDeps) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { this.tick(); }, SUPERVISOR.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** The current answer, looked at again now (Diagnostics asks while it is open). Raises nothing. */
  list(): SupervisorList {
    return this.evaluate(false);
  }

  /** The person said Wait on a silent chat. */
  wait(sessionId: string): void {
    this.waitUntil.set(sessionId, this.d.now() + SUPERVISOR.waitMs);
    this.tick();
  }

  /** The timer: look again and raise what is new. */
  tick(): void {
    try {
      const now = this.d.now();
      if (this.lastTick !== null && (now < this.lastTick || now - this.lastTick > SUPERVISOR.wakeGapMs)) this.awakeSince = now;
      this.lastTick = now;
      const chats = this.evaluate(true).chats.filter((c) => c.flags.some((f) => f.rule === 'stuck')).map((c) => ({ sessionId: c.sessionId, lastAt: c.stats.lastProgressAt ?? now }));
      const said = chats.map((c) => `${c.sessionId}:${c.lastAt}`).sort().join();
      if (said !== this.saidStuck) { this.saidStuck = said; this.d.stuck?.({ chats }); }
    } catch (err) { this.d.log('supervisor check failed', err); }
  }

  private evaluate(raise: boolean): SupervisorList {
    const now = this.d.now();
    if (!this.d.allowed()) {
      this.active = new Set();
      this.cache = { enabled: false, watching: 0, checkedAt: now, chats: [] };
      return this.cache;
    }
    const cfg = this.d.settings();
    const chats: SupervisorChat[] = [];
    const nowActive = new Set<string>();
    let watching = 0;
    for (const c of this.d.chats()) {
      if (c.status !== 'working') continue;
      watching++;
      try {
        const names = this.d.names(c.id);
        if (!names) continue;
        // Ticket 1998: the times are only shown in Diagnostics; reading a long chat's spans from a cold file held the timer for seconds.
        const t = raise ? null : this.d.time(c.id);
        const r = superviseChat({
          sessionId: c.id, who: c.who, agent: c.kind, // The ledger is read on the timer only when a budget can be crossed; Diagnostics (`list`) always shows the cost.
          chatCostUsd: raise && cfg.budgetUsd === null ? null : (raise ? this.d.chatCostSoon ?? this.d.chatCost : this.d.chatCost)?.(c.id), working: true, exact: c.exact !== false, awakeSince: this.awakeSince, messages: this.d.messages(c.id, SUPERVISOR.scanMessages), lastEventAt: c.lastEventAt,
          budgetUsd: cfg.budgetUsd, off: cfg.off, limits: cfg.limits, agentMs: t?.agentMs ?? null, waitMs: t?.waitMs ?? null, now,
        });
        if ((this.waitUntil.get(c.id) ?? 0) > now) r.flags = r.flags.filter((f) => f.rule !== 'stuck');
        if (r.flags.length === 0) continue;
        chats.push({ sessionId: c.id, projectName: names.project, chatName: names.chat, flags: r.flags, stats: r.stats });
        for (const f of r.flags) {
          const key = `${f.sessionId}:${f.rule}`;
          nowActive.add(key);
          if (!raise || this.active.has(key)) continue;
          if (now - (this.lastRaised.get(key) ?? -Infinity) < SUPERVISOR.alertCooldownMs) continue;
          this.lastRaised.set(key, now);
          try { this.d.raised(f); } catch (err) { this.d.log('supervisor alert failed', err); }
        }
      } catch (err) {
        this.d.log('supervisor could not look at a chat', err);
      }
    }
    if (raise) {
      this.active = nowActive;
      // Forget cooldown entries for chats that are no longer flagged long enough ago (bounded memory).
      for (const [k, at] of this.lastRaised) if (now - at > SUPERVISOR.alertCooldownMs * 6 && !nowActive.has(k)) this.lastRaised.delete(k);
    }
    chats.sort((a, b) => Math.max(...b.flags.map((f) => f.since)) - Math.max(...a.flags.map((f) => f.since)) || a.sessionId.localeCompare(b.sessionId));
    this.cache = { enabled: true, watching, checkedAt: now, chats: chats.slice(0, SUPERVISOR.listMax) };
    return this.cache;
  }
}

export type { SupervisorRuleId };
