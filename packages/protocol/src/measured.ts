import { TURN_ACTUALS, UNITS } from './config.js';
import type { Part } from './schemas/index.js';

/**
 * IDX-662: what IDX itself measured for a chat's turns, from the turn summaries the drivers write (`worked` + `usage` parts). Time is
 * IDX's own clock (turn start to end); steps are the turn's tool calls; tokens and cost only where the CLI reported them. A figure that
 * was not reported is absent, never 0. The host hands it to the chat with the next message (`measuredContext`) and the chat header shows
 * the per-chat total (`measuredTitle`), so neither the agent nor the person ever has to write "not measured".
 */
export interface TurnMeasure {
  ms: number;
  steps: number;
  outTokens?: number | undefined;
  /** The CLI's API-equivalent estimate; absent when the CLI reports none. */
  costUsd?: number | undefined;
  /** The CLI's own turn time (Claude `duration_ms`), to check the clock against. */
  cliMs?: number | undefined;
}

export interface ChatMeasure {
  turns: number;
  ms: number;
  steps: number;
  /** Absent when no turn reported tokens. */
  outTokens?: number | undefined;
  /** Absent when no turn reported a cost. */
  costUsd?: number | undefined;
  /** Sum of the CLI's own times, only when every turn has one (else a comparison would be lopsided). */
  cliMs?: number | undefined;
  last?: TurnMeasure | undefined;
}

interface MessageLike { role: string; parts: readonly Part[] }

/** One measure per turn summary (a system message carrying `worked` and/or `usage`). A summary with neither (files only) is skipped. */
export function turnMeasure(m: MessageLike): TurnMeasure | null {
  if (m.role !== 'system') return null;
  let worked: Extract<Part, { type: 'worked' }> | undefined;
  let usage: Extract<Part, { type: 'usage' }> | undefined;
  for (const p of m.parts) {
    if (p.type === 'worked') worked = p;
    else if (p.type === 'usage') usage = p;
  }
  if (!worked && !usage) return null;
  const ms = usage?.durationMs ?? worked?.durationMs ?? 0;
  return {
    ms,
    steps: worked?.toolCount ?? 0,
    ...(usage && (usage.outputTokens > 0 || usage.inputTokens > 0) ? { outTokens: usage.outputTokens } : {}),
    ...(usage && usage.costUsd > 0 ? { costUsd: usage.costUsd } : {}),
    ...(usage?.cliDurationMs !== undefined ? { cliMs: usage.cliDurationMs } : {}),
  };
}

export function chatMeasure(messages: readonly MessageLike[]): ChatMeasure {
  const turns = messages.map(turnMeasure).filter((t): t is TurnMeasure => t !== null);
  return sumMeasures(turns);
}

export function sumMeasures(turns: readonly TurnMeasure[]): ChatMeasure {
  const withTokens = turns.filter((t) => t.outTokens !== undefined);
  const withCost = turns.filter((t) => t.costUsd !== undefined);
  const withCli = turns.filter((t) => t.cliMs !== undefined);
  return {
    turns: turns.length,
    ms: turns.reduce((s, t) => s + t.ms, 0),
    steps: turns.reduce((s, t) => s + t.steps, 0),
    ...(withTokens.length > 0 ? { outTokens: withTokens.reduce((s, t) => s + (t.outTokens ?? 0), 0) } : {}),
    ...(withCost.length > 0 ? { costUsd: withCost.reduce((s, t) => s + (t.costUsd ?? 0), 0) } : {}),
    ...(turns.length > 0 && withCli.length === turns.length ? { cliMs: withCli.reduce((s, t) => s + (t.cliMs ?? 0), 0) } : {}),
    ...(turns.length > 0 ? { last: turns[turns.length - 1] } : {}),
  };
}

/** 43s · 13m 53s · 1h 2m (the renderer's `formatDuration`, kept here so the host words a time the same way). */
export function measuredDuration(ms: number): string {
  const { secondMs, secondsPerMinute: perMin, minutesPerHour: perHour } = UNITS;
  const s = Math.max(0, Math.round(ms / secondMs));
  if (s < perMin) return `${s}s`;
  const m = Math.floor(s / perMin);
  if (m < perHour) return `${m}m ${s % perMin}s`;
  return `${Math.floor(m / perHour)}h ${m % perHour}m`;
}

const tokens = (n: number): string => {
  const short = (v: number, unit: string) => `${v.toFixed(1).replace(/\.0$/, '')}${unit}`;
  if (n >= UNITS.million) return short(n / UNITS.million, 'M');
  if (n >= UNITS.thousand) return short(n / UNITS.thousand, 'k');
  return String(Math.round(n));
};

/** "13m 53s, 48 steps, 12.4k tokens out, ≈ $0.42 CLI estimate": the reported figures only, in one order. */
export function measureFigures(t: { ms: number; steps: number; outTokens?: number | undefined; costUsd?: number | undefined }): string {
  const c = TURN_ACTUALS.measured;
  return [
    measuredDuration(t.ms),
    c.steps(t.steps),
    ...(t.outTokens !== undefined ? [c.tokensOut(tokens(t.outTokens), t.outTokens)] : []),
    ...(t.costUsd !== undefined ? [c.cost(t.costUsd.toFixed(2))] : []),
  ].join(', ');
}

/**
 * The hidden line the chat receives with its next message: the turns that ended since the person last wrote (newest = "last turn"),
 * and the chat so far. Empty when no turn has ended since (nothing new to say). Wrapped like the other hidden context (`system-reminder`).
 */
export function measuredContext(since: readonly TurnMeasure[], chat: ChatMeasure): string {
  if (since.length === 0 || chat.turns === 0) return '';
  const c = TURN_ACTUALS.measured;
  const lastTurn = sumMeasures(since);
  const head = since.length === 1 ? c.lastTurn(measureFigures(lastTurn)) : c.lastTurns(since.length, measureFigures(lastTurn));
  const total = c.chatSoFar(measureFigures(chat), chat.turns);
  const missing = chat.costUsd === undefined ? ` ${c.noCost}` : '';
  return `<${c.tag}>\n${c.prefix} ${head}; ${total}.${missing} ${c.use}\n</${c.tag}>`;
}

/** The chat header's hover text for the per-chat total: IDX's clock first, the CLI's own figure beside it when there is one. */
export function measuredTitle(chat: ChatMeasure, cliName?: string): string {
  const c = TURN_ACTUALS.measured;
  const lines = [c.titleChat(measureFigures(chat), chat.turns)];
  if (chat.last) lines.push(c.titleLast(measureFigures(chat.last)));
  if (chat.cliMs !== undefined && cliName) lines.push(c.titleCli(cliName, measuredDuration(chat.cliMs)));
  lines.push(c.titleExplain);
  return lines.join('\n');
}
