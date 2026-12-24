import { TURN_ACTUALS, UNITS, USAGE_LEDGER } from './config.js';
import type { Part } from './schemas/index.js';

/**
 * IDX-662: what IDX itself measured for a chat's turns, from the turn summaries the drivers write (`worked` + `usage` parts). Time is
 * IDX's own clock (turn start to end); steps are the turn's tool calls; tokens and cost only where the CLI reported them. A figure that
 * was not reported is absent, never 0. IDX owns actuals (IDX-693): the turn's Worked line and the chat header (`measuredTitle`) show them;
 * the agent gets only a calibration line after a real task (`measuredContext`) and is told not to report it.
 */
export interface TurnMeasure {
  ms: number;
  steps: number;
  outTokens?: number | undefined;
  /** The CLI's API-equivalent estimate; absent when the CLI reports none. */
  costUsd?: number | undefined;
  /** The CLI's own turn time (Claude `duration_ms`), to check the clock against. */
  cliMs?: number | undefined;
  /** IDX-1606: true when the stored time was missing, negative or longer than `USAGE_LEDGER.maxTurnMs` (it is 0 here and counts as not measured, never as time). */
  unmeasured?: true | undefined;
}

export interface ChatMeasure {
  turns: number;
  ms: number;
  steps: number;
  /** IDX-1606: how many turns had no believable time and are left out of `ms`. Absent when none. */
  unmeasuredTurns?: number | undefined;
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
  // IDX-755: one clock. The worked part is IDX wall time (turn start to end). usage.durationMs can be the CLI's own figure, so it never wins when both exist.
  const raw = worked?.durationMs ?? usage?.durationMs;
  // IDX-1606: a time from a missing start (now - 0 = the whole Unix time, ~56 years), negative or beyond the sane cap is "not measured".
  const sane = raw !== undefined && Number.isFinite(raw) && raw >= 0 && raw <= USAGE_LEDGER.maxTurnMs;
  const ms = sane ? raw : 0;
  return {
    ms,
    ...(raw !== undefined && !sane ? { unmeasured: true as const } : {}),
    steps: worked?.toolCount ?? 0,
    ...(usage && (usage.outputTokens > 0 || usage.inputTokens > 0) ? { outTokens: usage.outputTokens } : {}),
    ...(usage && usage.costUsd !== null && usage.costUsd > 0 ? { costUsd: usage.costUsd } : {}),
    ...(usage?.cliDurationMs !== undefined ? { cliMs: usage.cliDurationMs } : {}),
  };
}

/**
 * IDX-755: when the open turn began, or null when the newest turn already has its summary.
 * The clock starts at the latest user prompt after that summary. A queued message does not start it.
 * A reply the agent continued with no new prompt starts at that reply. The header adds `now - this` once.
 */
export function openTurnStartedAt(messages: readonly { role: string; ts: number; queued?: boolean | undefined; parts: readonly { type: string }[] }[]): number | null {
  let lastSummary = -1;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === 'system' && m.parts.some((p) => p.type === 'worked' || p.type === 'usage')) lastSummary = i;
  }
  let start: number | null = null;
  for (let i = lastSummary + 1; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.queued === true) continue;
    // IDX-1606: a row with no time (0) cannot start a clock: now - 0 is 56 years.
    if (!Number.isFinite(m.ts) || m.ts <= 0) continue;
    if (m.role === 'user') start = m.ts;
    else if (start === null) start = m.ts;
  }
  return start;
}

/**
 * IDX-1519: the ONE cost rule. Claude Code keeps a running `total_cost_usd` for the session and restores it into a resumed or forked call
 * (https://code.claude.com/docs/en/agent-sdk/cost-tracking), so before the driver fix the first reply after each resume booked the whole
 * history as its own cost. A reply costs the change in that running total since the previous reply that carried one (the total itself when
 * it went down: it started over). The first reply in the list keeps its stored figure (the list may be a window: the earlier total is
 * unknown). A reply with no total, a total of 0, a null cost or a non-positive change keeps its stored figure; tokens are never touched.
 * A reply the repair already rewrote (`costAsStoredUsd` set) passes through, so nothing is corrected twice. Only agents whose total is
 * the CLI's own restored running total follow this rule; every other agent keeps what it stored (its total is IDX's own sum per launch).
 * The host's repair, the host's SQL read for the ledger (`usage-cost-fixed.ts`, same rule, parity-tested) and every reader call this.
 */
export const RUNNING_TOTAL_AGENTS: readonly string[] = ['claude'];

/** One reply's stored figures, in chat order. */
export interface CostReply { cost: number | null; total: number | null; repaired?: boolean }

/** The corrected cost of each reply (same length and order); a reply the rule leaves alone returns its stored cost. */
export function correctedReplyCosts(replies: readonly CostReply[], agent: string | undefined): Array<number | null> {
  const out = replies.map((r) => r.cost);
  if (agent === undefined || !RUNNING_TOTAL_AGENTS.includes(agent)) return out;
  let prev: number | null = null;
  replies.forEach((r, i) => {
    if (r.total === null || !Number.isFinite(r.total) || r.total <= 0) return;
    const before = prev;
    prev = r.total;
    if (before === null || r.cost === null || r.repaired === true) return;
    const delta = Math.round((r.total >= before ? r.total - before : r.total) * 1e6) / 1e6;
    if (delta <= 0 || delta === r.cost) return;
    out[i] = delta;
  });
  return out;
}

/** Every usage part of the messages, in order, as the rule's input. */
function costRepliesOf(messages: readonly { parts: readonly Part[] }[]): CostReply[] {
  const replies: CostReply[] = [];
  for (const m of messages) for (const p of m.parts) if (p.type === 'usage') replies.push({ cost: p.costUsd, total: p.totalCostUsd, repaired: p.costAsStoredUsd !== undefined });
  return replies;
}

/** The corrected copy of a message, kept while its costs stay the same: an unchanged row is the same object at every read. */
const costCopies = new WeakMap<object, { parts: readonly Part[]; costs: ReadonlyArray<number | null>; copy: unknown }>();

/** The messages with each usage part's cost corrected by the rule. Returns the same array when nothing changes. `agent` is the chat's agent (its session kind). */
export function withCorrectedCosts<T extends { parts: readonly Part[] }>(messages: readonly T[], agent: string | undefined): readonly T[] {
  if (agent === undefined || !RUNNING_TOTAL_AGENTS.includes(agent)) return messages;
  const fixed = correctedReplyCosts(costRepliesOf(messages), agent);
  let n = 0;
  let out: T[] | null = null;
  messages.forEach((m, i) => {
    let parts: Part[] | null = null;
    m.parts.forEach((p, k) => {
      if (p.type !== 'usage') return;
      const cost = fixed[n++]!;
      if (cost === p.costUsd) return;
      parts ??= [...m.parts];
      parts[k] = { ...p, costUsd: cost };
    });
    if (!parts) return;
    const costs = (parts as Part[]).flatMap((p) => (p.type === 'usage' ? [p.costUsd] : []));
    const hit = costCopies.get(m);
    const copy = hit && hit.parts === m.parts && hit.costs.length === costs.length && hit.costs.every((c, k) => c === costs[k]) ? hit.copy as T : { ...m, parts };
    if (copy !== hit?.copy) costCopies.set(m, { parts: m.parts, costs, copy });
    out ??= [...messages];
    out[i] = copy;
  });
  return out ?? messages;
}

/**
 * The chat's cost so far, each reply counted once: the sum of the corrected costs of the replies that reported one. Null when none did
 * (never 0). Spend alerts, the Supervisor budget rule and the Observer "Over" rule read this, not a stored running total (which is the
 * CLI's restored history for Claude and restarts at every launch for the other agents).
 */
export function chatCostTotal(messages: readonly { parts: readonly Part[] }[], agent: string | undefined): number | null {
  const costs = correctedReplyCosts(costRepliesOf(messages), agent);
  let sum = 0;
  let any = false;
  for (const c of costs) if (c !== null && c > 0) { sum += c; any = true; }
  return any ? Math.round(sum * 1e6) / 1e6 : null;
}

/**
 * What the chat's replies since `sinceTs` cost (each counted once, the shared rule), null when none of them reported a cost. The rows may
 * be a window of the chat: the rule needs only the reply before the first one counted, so a sliding window does not move the answer.
 * The Observer's "Over" rule reads this against the person's own dollar figure.
 */
export function chatCostSince(messages: readonly { ts: number; parts: readonly Part[] }[], agent: string | undefined, sinceTs: number): number | null {
  const owners: number[] = [];
  const replies: CostReply[] = [];
  messages.forEach((m, i) => { for (const p of m.parts) if (p.type === 'usage') { replies.push({ cost: p.costUsd, total: p.totalCostUsd, repaired: p.costAsStoredUsd !== undefined }); owners.push(i); } });
  const costs = correctedReplyCosts(replies, agent);
  let sum = 0;
  let any = false;
  costs.forEach((c, k) => { if (c !== null && c > 0 && messages[owners[k]!]!.ts >= sinceTs) { sum += c; any = true; } });
  return any ? Math.round(sum * 1e6) / 1e6 : null;
}

/** `maxMs`: the total can never exceed this (the time since the chat was created). */
export function chatMeasure(messages: readonly MessageLike[], agent?: string, opts: { maxMs?: number | undefined } = {}): ChatMeasure {
  const turns = withCorrectedCosts(messages, agent).map(turnMeasure).filter((t): t is TurnMeasure => t !== null);
  const sum = sumMeasures(turns);
  return opts.maxMs !== undefined && Number.isFinite(opts.maxMs) && sum.ms > opts.maxMs ? { ...sum, ms: Math.max(0, opts.maxMs) } : sum;
}

export function sumMeasures(turns: readonly TurnMeasure[]): ChatMeasure {
  const unmeasured = turns.filter((t) => t.unmeasured === true).length;
  const withTokens = turns.filter((t) => t.outTokens !== undefined);
  const withCost = turns.filter((t) => t.costUsd !== undefined);
  const withCli = turns.filter((t) => t.cliMs !== undefined);
  return {
    turns: turns.length,
    ms: turns.reduce((s, t) => s + t.ms, 0),
    steps: turns.reduce((s, t) => s + t.steps, 0),
    ...(unmeasured > 0 ? { unmeasuredTurns: unmeasured } : {}),
    ...(withTokens.length > 0 ? { outTokens: withTokens.reduce((s, t) => s + (t.outTokens ?? 0), 0) } : {}),
    ...(withCost.length > 0 ? { costUsd: withCost.reduce((s, t) => s + (t.costUsd ?? 0), 0) } : {}),
    ...(turns.length > 0 && withCli.length === turns.length ? { cliMs: withCli.reduce((s, t) => s + (t.cliMs ?? 0), 0) } : {}),
    ...(turns.length > 0 ? { last: turns[turns.length - 1] } : {}),
  };
}

/**
 * IDX-755: the one duration for a chat. Finished turns contribute `finishedMs` (each turn's wall time). An open turn adds
 * `now - startedAt` once. The header is the only place that shows it.
 */
export function chatWallMs(finishedMs: number, open: { startedAt: number; now: number } | null): number {
  // IDX-1606: an open turn that began at 0 or longer ago than the sane cap adds nothing (not measured).
  const span = open === null ? 0 : open.now - open.startedAt;
  const extra = open !== null && open.startedAt > 0 && span > 0 && span <= USAGE_LEDGER.maxTurnMs ? span : 0;
  return Math.max(0, finishedMs) + extra;
}

/** "Worked 1h 2m" when the chat is idle, "Working for 1m 5s" while a turn is open. Same clock, two words. */
export function chatClockLabel(ms: number, live: boolean): string {
  // "2m 0s" reads like a stopwatch. A whole minute is "2m".
  const time = measuredDuration(ms).replace(/ 0s$/, '');
  return live ? TURN_ACTUALS.measured.workingFor(time) : TURN_ACTUALS.measured.chip(time);
}

/** ticket 1832: the header's quiet time ("4h 23m"), no "Worked"; the full sentence is `chatClockLabel` in the hover. */
export function chatClockShort(ms: number): string {
  return measuredDuration(ms).replace(/ 0s$/, '');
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

/** IDX-693 / ticket 147: a dollar figure only for an account billed per token; on a plan it is a list-price estimate, not a charge. */
const priced = <T extends { costUsd?: number | undefined }>(t: T, metered: boolean): T => (metered ? t : { ...t, costUsd: undefined });

/**
 * IDX-693: the hidden calibration line the chat receives with its next message, only after a real task: the turns that ended since the
 * person last wrote, summed, when they took at least `calibrationMinMs`. Empty otherwise (a quick reply hands the agent nothing to narrate).
 * Cost only for a metered account. It tells the agent the person already sees these figures and not to report them. Wrapped like the
 * other hidden context (`system-reminder`).
 */
export function measuredContext(since: readonly TurnMeasure[], opts: { metered: boolean }): string {
  if (since.length === 0) return '';
  const c = TURN_ACTUALS.measured;
  const lastTurn = sumMeasures(since);
  if (lastTurn.ms < c.calibrationMinMs) return '';
  const figures = measureFigures(priced(lastTurn, opts.metered));
  const head = since.length === 1 ? c.lastTurn(figures) : c.lastTurns(since.length, figures);
  return `<${c.tag}>\n${c.prefix} ${head}. ${c.use}\n</${c.tag}>`;
}

/**
 * The chat header's hover text for the per-chat total: IDX's clock first, the CLI's own figure beside it when there is one. A dollar
 * figure only when `metered` (ticket 147).
 */
export function measuredTitle(measure: ChatMeasure, cliName?: string, opts: { metered?: boolean | undefined } = {}): string {
  const c = TURN_ACTUALS.measured;
  const metered = opts.metered === true;
  const chat = priced(measure, metered);
  const lines = [c.titleChat(measureFigures(chat), chat.turns)];
  if (chat.last) lines.push(c.titleLast(measureFigures(priced(chat.last, metered))));
  if (chat.cliMs !== undefined && cliName) lines.push(c.titleCli(cliName, measuredDuration(chat.cliMs)));
  if (chat.unmeasuredTurns) lines.push(c.titleUnmeasured(chat.unmeasuredTurns));
  lines.push(c.titleExplain);
  return lines.join('\n');
}

/** IDX-693: an expectation the agent wrote for its turn, in its own words, with the time range it names. */
export interface Expectation { loMs: number; hiMs: number; label: string }

const UNIT_MS: ReadonlyArray<readonly [RegExp, number]> = [
  [/^h/i, 3_600_000],
  [/^m/i, 60_000],
  [/^s/i, 1_000],
];
const DURATION = /(?:(?:~|≈|about|around|roughly|approximately|approx\.?|under|up to)\s*)?(\d+(?:\.\d+)?)(?:\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?))?\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/i;

/**
 * IDX-693: the reply's "Expected: …" estimate line ("Expected: about 8 minutes of agent time", "**Expected this turn:** 3–4 min") and its
 * duration. Null when there is none (see `findExpectation` for what counts).
 */
export function parseExpectation(text: string): Expectation | null {
  return findExpectation(text)?.exp ?? null;
}

/** ticket 1925: the estimate's own label, with its colon ("Expected:", "Expected this turn:", "Expected time:"). */
const LABEL = /^expected(?:\s+(?:this\s+(?:turn|reply)|time|duration))?\s*[:：]\s*/i;
/** What may follow the time and still leave the line an estimate: nothing, punctuation, or "of agent time". */
const AFTER = /^\s*(?:$|[,.;(—–]|of\s)/i;
/** The estimate is said before starting, so it is looked for this many lines into a reply (and on its last line). */
const EARLY_LINES = 5;

/**
 * ticket 1925: only a line that is nothing but the estimate, outside code, near the start or at the very end. "Expected: the page loads in
 * under 2 seconds" or "Expected 10 min, took 40 min" are part of the answer and stay.
 */
function findExpectation(text: string): { index: number; exp: Expectation } | null {
  const lines = text.split('\n');
  const last = lines.findLastIndex((l) => l.trim() !== '');
  let fenced = false;
  let said = 0;
  for (let index = 0; index < lines.length; index++) {
    if (/^\s*(?:```|~~~)/.test(lines[index]!)) { fenced = !fenced; said++; continue; }
    if (lines[index]!.trim() !== '') said++;
    if (fenced || (said > EARLY_LINES && index !== last)) continue;
    const line = lines[index]!.replace(/\*\*|__/g, '').replace(/^[\s>*_#-]+/, '');
    const label = LABEL.exec(line);
    if (!label) continue;
    const rest = line.slice(label[0].length);
    const m = DURATION.exec(rest);
    if (!m || m.index !== 0 || !AFTER.test(rest.slice(m[0].length)) || /\b(?:actual|actually|took)\b/i.test(rest)) continue;
    const unit = UNIT_MS.find(([re]) => re.test(m[3]!))?.[1] ?? 0;
    const a = Number(m[1]) * unit;
    const b = m[2] !== undefined ? Number(m[2]) * unit : a;
    if (!(a > 0)) continue;
    return { index, exp: { loMs: Math.min(a, b), hiMs: Math.max(a, b), label: m[0].trim() } };
  }
  return null;
}

/**
 * IDX-739: the same text without the "Expected: …" line that `parseExpectation` reads (the app shows it as a chip on the Worked line).
 * Display only: the stored reply is never changed, and Copy keeps the line. Returns the text untouched when there is no such line.
 */
export function withoutExpectation(text: string): string {
  const found = findExpectation(text);
  if (!found) return text;
  const lines = text.split('\n');
  lines.splice(found.index, 1);
  // A blank line left behind where the line was (above or below) would leave a gap: keep one at most.
  if (lines[found.index] !== undefined && lines[found.index]!.trim() === '' && (found.index === 0 || lines[found.index - 1]!.trim() === '')) lines.splice(found.index, 1);
  return lines.join('\n');
}

/** IDX-693: more than `TURN_ACTUALS.expected.overRatio` above the expectation's upper end. */
export const overExpectation = (e: Expectation, actualMs: number): boolean => actualMs > e.hiMs * TURN_ACTUALS.expected.overRatio;
