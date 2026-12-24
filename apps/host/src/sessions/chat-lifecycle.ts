/**
 * IDX-157: which live chat CLIs to stop. Pure, so the policy is tested on its own (session-service applies it).
 * - idle: unused for longer than `idleStopMs` (0 = never), and not busy.
 * - overCap: after the idle stops, still more than `maxLive` running: the least recently used non-busy ones.
 * A busy chat (a turn, a permission or question, a background task or subagent, phone access, a terminal handoff,
 * still starting) is never picked; when only busy chats are left the cap is exceeded rather than cut a turn short.
 */
export interface LiveChatState {
  id: string;
  lastUsed: number;
  idleMs: number;
  /** Why it must keep running now (undefined = it may stop). */
  busy?: string | undefined;
  /** Its last turn failed: over the cap it stops before any healthy chat. */
  failed?: boolean | undefined;
}

export function pickStops(live: readonly LiveChatState[], o: { idleStopMs: number; maxLive: number }): { idle: string[]; overCap: string[] } {
  const idle = o.idleStopMs > 0 ? live.filter((c) => !c.busy && c.idleMs >= o.idleStopMs).map((c) => c.id) : [];
  const left = live.filter((c) => !idle.includes(c.id));
  const excess = left.length - Math.max(0, o.maxLive);
  if (excess <= 0) return { idle, overCap: [] };
  const overCap = left.filter((c) => !c.busy).sort((a, b) => Number(b.failed ?? false) - Number(a.failed ?? false) || a.lastUsed - b.lastUsed).slice(0, excess).map((c) => c.id);
  return { idle, overCap };
}

/** What the lifecycle needs from settings and the resource budget (IDX-164): read at every check, never cached by the caller. */
export interface ChatLifecycleSettings {
  idleStopMs(): number;
  maxLive(): number;
  /** Where the two numbers come from, for Settings ▸ Diagnostics. */
  view?(): { automatic: boolean; pressure: 'normal' | 'warn' | 'critical'; totalBytes: number; availableBytes: number; perChatBytes: number; maxBytes: number; agentTerminals?: number };
  /** IDX-1446: a new agent is starting (a chat CLI, or an agent in a terminal tab): the host may warn when memory is critical. `not` = that agent itself, left out of the count. */
  agentStarting?(not: { sessionId?: string; terminalId?: string }): void;
}
