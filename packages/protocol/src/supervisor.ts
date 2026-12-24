import { z } from 'zod';
import { SUPERVISOR, resolveSupervisorLimit, supervisorRuleOn, type SupervisorRuleId } from './config-supervisor.js';
import { chatCostTotal, correctedReplyCosts } from './measured.js';
import type { Message } from './schemas/entities.js';

/*
 * ticket 506: the supervisor's rules, pure. Every rule reads only the stored rows of a chat, the CLI's own cost reports and a clock passed
 * in; never a transcript's words, a model or the network. A figure it cannot measure is null ("not measured"), never zero.
 */

export const SupervisorFlag = z.object({
  rule: z.enum(['stuck', 'failing', 'loop', 'budget']),
  sessionId: z.string().min(1),
  /** When the condition became true (ms). */
  since: z.number(),
  /** The sentence behind the flag (what it saw, with the numbers). */
  text: z.string(),
});
export type SupervisorFlag = z.infer<typeof SupervisorFlag>;

/** What the supervisor measured for one working chat, flagged or not (Diagnostics lists these). */
export const SupervisorStats = z.object({
  /** When the chat last stored anything (ms); null = nothing yet. */
  lastProgressAt: z.number().nullable(),
  /** Failed tool steps at the end of the current turn. */
  failedInRow: z.number().int().nonnegative(),
  /** The most one tool+input pair was called among the newest calls of the turn, and its name. */
  repeatCalls: z.number().int().nonnegative(),
  repeatTool: z.string().nullable(),
  /** The CLI's running cost for the chat; null = the CLI reports none. */
  costUsd: z.number().nullable(),
  /** Spend per hour over the last burn window; null = not enough reports to say. */
  burnUsdPerHour: z.number().nullable(),
  /** The chat budget (Settings ▸ Spend alerts); null = none set. */
  budgetUsd: z.number().nullable(),
  /** Time the chat spent working vs waiting on the person, from the time ledger (ms); null = not recorded. */
  agentMs: z.number().nullable(),
  waitMs: z.number().nullable(),
});
export type SupervisorStats = z.infer<typeof SupervisorStats>;

export const SupervisorChat = z.object({
  sessionId: z.string().min(1),
  projectName: z.string(),
  chatName: z.string(),
  flags: z.array(SupervisorFlag),
  stats: SupervisorStats,
});
export type SupervisorChat = z.infer<typeof SupervisorChat>;

export const SupervisorList = z.object({
  /** False = the Labs switch is Off: nothing is watched and nothing is listed. */
  enabled: z.boolean(),
  /** Working chats looked at on the last check. */
  watching: z.number().int().nonnegative(),
  checkedAt: z.number().nullable(),
  /** Only the chats that have at least one flag, newest flag first. */
  chats: z.array(SupervisorChat),
});
export type SupervisorList = z.infer<typeof SupervisorList>;

/** The silent chats as they stand now: what every window lists under Needs you (`supervisor.stuck`). `lastAt` = when it last said anything. */
export const SupervisorStuck = z.object({ chats: z.array(z.object({ sessionId: z.string().min(1), lastAt: z.number() })) });
export type SupervisorStuck = z.infer<typeof SupervisorStuck>;

export interface SupervisorInput {
  sessionId: string;
  /** The CLI's display name for sentences. */
  who: string;
  working: boolean;
  /** Oldest first. */
  messages: readonly Pick<Message, 'role' | 'ts' | 'parts' | 'queued'>[];
  /** The session row's last event time. */
  lastEventAt: number;
  budgetUsd: number | null;
  off: readonly string[];
  limits: Readonly<Record<string, number>>;
  agentMs?: number | null;
  waitMs?: number | null;
  now: number;
  /** IDX-1519: the chat's agent (its session kind); decides whether the one cost rule applies to its running totals. */
  agent?: string | undefined;
  /** False = the CLI's state is judged from its output (a hook-less terminal): there is no quiet clock to read, so never Stuck. */
  exact?: boolean;
  /** When the host last noticed it had been asleep or frozen (0 = never): silence before it does not count. */
  awakeSince?: number;
  /** IDX-1519: the whole chat's corrected cost from the usage ledger (the rows are a window, so a sum of them is not the chat). Undefined = the ledger has none: the rows given are summed. */
  chatCostUsd?: number | null | undefined;
}

const MIN = 60_000;
const age = (ms: number): string => (ms >= 60 * MIN ? `${Math.floor(ms / (60 * MIN))} h ${Math.floor((ms % (60 * MIN)) / MIN)} min` : `${Math.max(1, Math.floor(ms / MIN))} min`);
const usd = (v: number): string => `$${v.toFixed(2)}`;
const cut = (s: string): string => (s.length > SUPERVISOR.maxCallChars ? `${s.slice(0, SUPERVISOR.maxCallChars - 1)}…` : s);

/** JSON with sorted keys: the same input always gives the same text. */
export function stableJson(v: unknown): string {
  const seen = new WeakSet<object>();
  const go = (x: unknown): unknown => {
    if (typeof x !== 'object' || x === null) return x;
    if (seen.has(x)) return '[circular]';
    seen.add(x);
    if (Array.isArray(x)) return x.map(go);
    return Object.fromEntries(Object.keys(x).sort().map((k) => [k, go((x as Record<string, unknown>)[k])]));
  };
  try { return JSON.stringify(go(v)) ?? 'null'; } catch { return 'unserializable'; }
}

const isUserText = (m: SupervisorInput['messages'][number]): boolean => m.role === 'user' && !m.queued && m.parts.some((p) => p.type === 'text');

/** The current turn's rows: everything after the person's last message (inside the rows given). */
function currentTurn(messages: SupervisorInput['messages']): SupervisorInput['messages'] {
  for (let i = messages.length - 1; i >= 0; i--) if (isUserText(messages[i]!)) return messages.slice(i + 1);
  return messages;
}

/** A tool step of this turn that has no result yet: it is running, and a running step is not silence. */
export function toolRunning(turn: SupervisorInput['messages']): boolean {
  const open = new Set<string>();
  for (const m of turn) for (const p of m.parts) {
    if (p.type === 'tool_use') open.add(p.id);
    else if (p.type === 'tool_result' && !p.streaming) open.delete(p.id);
  }
  return open.size > 0;
}

/** The run of failed tool results at the end of the turn (a success ends it) and the time of the newest failure. */
export function failedRun(turn: SupervisorInput['messages']): { run: number; at: number } {
  let run = 0;
  let at = 0;
  scan: for (let i = turn.length - 1; i >= 0; i--) {
    const m = turn[i]!;
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const p = m.parts[j]!;
      if (p.type !== 'tool_result') continue;
      if (!p.isError) break scan;
      run++;
      at = Math.max(at, m.ts);
    }
  }
  return { run, at };
}

/** Among the newest `loopWindow` tool calls of the turn: the most times one tool+input pair appears. */
export function repeatedCall(turn: SupervisorInput['messages']): { n: number; tool: string | null; at: number } {
  const calls: Array<{ key: string; name: string; ts: number }> = [];
  for (let i = turn.length - 1; i >= 0 && calls.length < SUPERVISOR.loopWindow; i--) {
    const m = turn[i]!;
    for (let j = m.parts.length - 1; j >= 0 && calls.length < SUPERVISOR.loopWindow; j--) {
      const p = m.parts[j]!;
      if (p.type === 'tool_use') calls.push({ key: `${p.name}\u0000${stableJson(p.input)}`, name: p.name, ts: m.ts });
    }
  }
  const counts = new Map<string, { n: number; name: string; at: number }>();
  for (const c of calls) {
    const e = counts.get(c.key);
    if (e) { e.n++; e.at = Math.max(e.at, c.ts); } else counts.set(c.key, { n: 1, name: c.name, at: c.ts });
  }
  let best = { n: 0, tool: null as string | null, at: 0 };
  for (const e of counts.values()) if (e.n > best.n) best = { n: e.n, tool: e.name, at: e.at };
  return best;
}

/**
 * IDX-1519: the chat's cost so far and the spend per hour over the burn window (null = cannot say). Cost counts each reply once (the shared rule
 * in `measured.ts`), never a stored running total: that is the CLI's restored history for Claude and restarts at every launch for the others.
 * `chatCostUsd` is the whole chat's figure from the ledger when the host has one; the rows given are only a window.
 */
export function costFacts(messages: SupervisorInput['messages'], now: number, agent?: string, chatCostUsd?: number | null): { cost: number | null; perHour: number | null } {
  const replies: Array<{ ts: number; cost: number | null; total: number | null }> = [];
  for (const m of messages) for (const p of m.parts) if (p.type === 'usage') replies.push({ ts: m.ts, cost: p.costUsd, total: p.totalCostUsd });
  const fixed = correctedReplyCosts(replies, agent);
  const points = replies.map((r, i) => ({ ts: r.ts, cost: fixed[i] ?? null })).filter((p): p is { ts: number; cost: number } => p.cost !== null && p.cost > 0);
  const cost = chatCostUsd !== undefined ? chatCostUsd : chatCostTotal(messages, agent);
  if (cost === null) return { cost: null, perHour: null };
  const inWin = points.filter((p) => now - p.ts <= SUPERVISOR.burnWindowMs);
  const first = inWin[0];
  const last = inWin.at(-1);
  if (!first || !last || inWin.length < 2) return { cost, perHour: null };
  const span = last.ts - first.ts;
  if (span < SUPERVISOR.burnMinSpanMs) return { cost, perHour: null };
  // The first reply in the window is the baseline: what the window spent after it, over the time between them.
  return { cost, perHour: (inWin.slice(1).reduce((s, p) => s + p.cost, 0) / span) * 3_600_000 };
}

export interface SupervisorResult { flags: SupervisorFlag[]; stats: SupervisorStats }

/** Every flag one chat has right now, in `SUPERVISOR.ids` order, with the numbers measured. A chat that is not working has none. */
export function superviseChat(f: SupervisorInput): SupervisorResult {
  const turn = currentTurn(f.messages);
  // A line the person queued is not the agent saying something.
  const newest = f.messages.reduce((t, m) => (m.queued ? t : Math.max(t, m.ts)), 0);
  const last = Math.max(f.lastEventAt, newest);
  const fail = failedRun(turn);
  const rep = repeatedCall(turn);
  const { cost, perHour } = costFacts(f.messages, f.now, f.agent, f.chatCostUsd);
  const stats: SupervisorStats = {
    lastProgressAt: last > 0 ? last : null, failedInRow: fail.run, repeatCalls: rep.n, repeatTool: rep.tool,
    costUsd: cost, burnUsdPerHour: perHour, budgetUsd: f.budgetUsd, agentMs: f.agentMs ?? null, waitMs: f.waitMs ?? null,
  };
  const flags: SupervisorFlag[] = [];
  if (!f.working) return { flags, stats };
  const push = (rule: SupervisorRuleId, since: number, text: string): void => { flags.push({ rule, sessionId: f.sessionId, since, text }); };
  const limit = (id: SupervisorRuleId): number => resolveSupervisorLimit(id, f.limits[id]);
  const on = (id: SupervisorRuleId): boolean => supervisorRuleOn(id, f.off);

  const nLoop = limit('loop');
  if (on('loop') && rep.n >= nLoop && rep.tool !== null) push('loop', rep.at, SUPERVISOR.copy.loop(f.who, rep.n, cut(rep.tool)));
  const nFail = limit('failing');
  if (on('failing') && fail.run >= nFail) push('failing', fail.at, SUPERVISOR.copy.failing(f.who, fail.run));
  const stuckAfter = limit('stuck') * MIN;
  const since = Math.max(last, f.awakeSince ?? 0);
  if (on('stuck') && f.exact !== false && last > 0 && f.now - since >= stuckAfter && !toolRunning(turn)) push('stuck', since + stuckAfter, SUPERVISOR.copy.stuck(f.who, age(f.now - since)));
  if (on('budget') && f.budgetUsd !== null && f.budgetUsd > 0 && cost !== null && cost >= f.budgetUsd) push('budget', newest, SUPERVISOR.copy.budget(usd(cost), usd(f.budgetUsd)));
  return { flags, stats };
}
