import { AGENT_PRESENCE } from '@idx/protocol/config';

/**
 * Ticket 1384: which built-in agents can run on this Mac right now. One background look per agent, all at once, each capped, so a
 * missing or hanging CLI never delays the window or a chat. The answer is cached; `profile.list` marks the accounts of an agent that
 * cannot run (`available: false`) and every window and the phone read that one mark. Nothing here signs in, reads a credential or
 * starts a chat: each probe is the CLI service's own `usablePath` (find the file, `--version` once).
 *
 * An agent switched off by the person (`off`) is never probed. A probe that throws or passes its cap counts as unknown, and unknown
 * never hides an agent: only a clear "not found or not working" does.
 */
export type PresenceAgent = 'claude' | 'codex' | 'gemini' | 'antigravity' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh';
export type PresenceState = 'ready' | 'missing' | 'off' | 'unknown';

export interface AgentPresenceDeps {
  /** Resolves true when the agent's CLI is usable, false when it is missing or does not work. */
  probes: Partial<Record<PresenceAgent, () => Promise<boolean>>>;
  /** Agents the person switched off: never probed, never shown. */
  off?: (agent: PresenceAgent) => boolean;
  /** Called when a refresh changed any state (the host re-sends the account list). */
  changed?: () => void;
  log?: (msg: string) => void;
  capMs?: number;
  now?: () => number;
}

const CAPPED = Symbol('capped');

export class AgentPresence {
  private states = new Map<PresenceAgent, PresenceState>();
  private running: Promise<void> | null = null;
  private at: number | null = null;

  constructor(private readonly d: AgentPresenceDeps) {}

  /** The last known state; `unknown` before the first look. */
  state(agent: PresenceAgent): PresenceState {
    if (this.d.off?.(agent)) return 'off';
    return this.states.get(agent) ?? 'unknown';
  }

  /** False only when the agent is known to be missing or broken. */
  usable(agent: PresenceAgent): boolean {
    return this.state(agent) !== 'missing';
  }

  snapshot(): { at: number | null; agents: Partial<Record<PresenceAgent, PresenceState>> } {
    const agents: Partial<Record<PresenceAgent, PresenceState>> = {};
    for (const a of Object.keys(this.d.probes) as PresenceAgent[]) agents[a] = this.state(a);
    return { at: this.at, agents };
  }

  /** A result someone else already has (a Settings check, a failed start): no new probe. */
  record(agent: PresenceAgent, usable: boolean): void {
    this.apply(new Map([[agent, usable ? 'ready' : 'missing']]));
  }

  /** Every probe at once. A second call while one runs joins it. */
  refresh(): Promise<void> {
    this.running ??= this.look().finally(() => { this.running = null; });
    return this.running;
  }

  /** Ticket 1387: an agent was switched on or off. Re-send the list at once, then look at the agents that are on (a turned-on one is checked again). */
  switched(): void {
    this.d.changed?.();
    void this.refresh().catch(() => undefined);
  }

  /** Look again when the last look is older than the stale time; never waits for it. */
  refreshIfStale(): void {
    const now = (this.d.now ?? Date.now)();
    if (this.at === null || now - this.at > AGENT_PRESENCE.staleMs) void this.refresh().catch(() => undefined);
  }

  private async look(): Promise<void> {
    const cap = this.d.capMs ?? AGENT_PRESENCE.probeCapMs;
    const entries = (Object.entries(this.d.probes) as [PresenceAgent, () => Promise<boolean>][]).filter(([a]) => !this.d.off?.(a));
    const results = await Promise.all(entries.map(async ([agent, probe]): Promise<[PresenceAgent, PresenceState]> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const capped = new Promise<typeof CAPPED>((resolve) => { timer = setTimeout(() => resolve(CAPPED), cap); timer.unref?.(); });
        const r = await Promise.race([probe(), capped]);
        if (r === CAPPED) { this.d.log?.(`agent presence: ${agent} did not answer in ${cap} ms`); return [agent, 'unknown']; }
        return [agent, r ? 'ready' : 'missing'];
      } catch {
        return [agent, 'unknown'];
      } finally {
        if (timer) clearTimeout(timer);
      }
    }));
    this.at = (this.d.now ?? Date.now)();
    this.apply(new Map(results));
  }

  private apply(next: Map<PresenceAgent, PresenceState>): void {
    let changed = false;
    for (const [agent, st] of next) {
      // Unknown never overwrites a known answer: a slow look keeps the last one.
      if (st === 'unknown' && this.states.has(agent)) continue;
      if (this.states.get(agent) !== st) { this.states.set(agent, st); changed = true; }
    }
    if (changed) this.d.changed?.();
  }
}
