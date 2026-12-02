import { CHAT_OPTIONS, TURN_ACTUALS, TURN_USAGE } from '#config';
import { withCorrectedCosts } from '@idx/protocol/measured';
import type { Message, Part } from '../host/rpc';
import { formatDuration, formatTokens, formatUsd } from '../lib/format';
import { useIdx } from '../store/context';

export type Usage = Extract<Part, { type: 'usage' }>;

/**
 * Gemini parity: the CLI gave a cost estimate. Gemini reports none (both costs 0): its usage omits "≈ $…" rather than
 * showing a misleading "≈ $0.00".
 */
export const hasCost = (u: Pick<Usage, 'costUsd' | 'totalCostUsd'>): boolean => (u.costUsd !== null && u.costUsd !== 0) || (u.totalCostUsd !== null && u.totalCostUsd !== 0);

/**
 * "Opus · 7k in · 300 out · 43s · ≈ $0.05" for a turn. ticket 155: `modelLabel` (the turn's model, by name) leads the
 * line. ticket 147: the "≈ $" (the CLI's API-equivalent estimate) only for a metered account (API key, Bedrock, Vertex,
 * gateway): on a subscription the turn is included in the plan and a dollar figure would read like a bill.
 */
/** ticket 202: "High effort · Fast" for the options a turn ran with; empty when none was chosen. */
export function optionsText(u: Pick<Usage, 'effort' | 'fastMode' | 'outputStyle'>): string {
  const level = u.effort === undefined ? undefined : CHAT_OPTIONS.effortLevels.find((l) => l.id === u.effort)?.label ?? u.effort;
  return [level ? CHAT_OPTIONS.turnEffort(level) : '', u.fastMode ? CHAT_OPTIONS.turnFast : '', u.outputStyle ? CHAT_OPTIONS.turnStyle(CHAT_OPTIONS.styleLabel(u.outputStyle)) : ''].filter(Boolean).join(' · ');
}

/** ticket 505, one rule for every CLI (`TURN_USAGE`): a one-call turn says "12k in"; a many-call turn leads with the last call's prompt, then the sum as "processed". */
export function inputText(u: Pick<Usage, 'inputTokens' | 'calls' | 'lastInputTokens'>): string {
  if ((u.calls ?? 1) <= 1) return `${formatTokens(u.inputTokens)} ${TURN_USAGE.inLabel}`;
  const sum = `${formatTokens(u.inputTokens)} ${TURN_USAGE.processed}`;
  return u.lastInputTokens === undefined ? sum : `${formatTokens(u.lastInputTokens)} ${TURN_USAGE.context} · ${sum}`;
}
/** True when the footer's input figure is the multi-step kind (its tooltip then explains the two numbers). */
export const isMultiCall = (u: Pick<Usage, 'calls'>): boolean => (u.calls ?? 1) > 1;

/**
 * ticket 594: the cost part of a footer. A reported cost shows as "≈ $…" on a metered account only (ticket 147); a cost the CLI did not
 * report says "cost not measured" and is never shown as zero or free. Empty when a cost is known but the account is not metered.
 */
export function costText(u: Pick<Usage, 'costUsd' | 'totalCostUsd'>, metered: boolean | undefined): string {
  if (!hasCost(u) || u.costUsd === null) return TURN_ACTUALS.costNotMeasured;
  return metered === true ? `≈ ${formatUsd(u.costUsd)}` : '';
}

export function usageLine(u: Usage, opts: { metered?: boolean | undefined; modelLabel?: string | undefined; omitTime?: boolean | undefined } = {}): string {
  const base = `${inputText(u)} · ${formatTokens(u.outputTokens)} out${opts.omitTime ? '' : ` · ${formatDuration(u.durationMs)}`}`;
  const cost = costText(u, opts.metered);
  const line = cost ? `${base} · ${cost}` : base;
  const head = [opts.modelLabel, optionsText(u)].filter(Boolean).join(' · ');
  return head ? `${head} · ${line}` : line;
}

/** ticket 187: the quiet repeat of a footer whose model is the same as the one before: "35 out · 2s" (cost still shown when metered). */
export function usageBriefLine(u: Usage, opts: { metered?: boolean | undefined; omitTime?: boolean | undefined } = {}): string {
  const base = `${formatTokens(u.outputTokens)} out${opts.omitTime ? '' : ` · ${formatDuration(u.durationMs)}`}`;
  const cost = costText(u, opts.metered);
  return cost ? `${base} · ${cost}` : base;
}

export interface ModelUse { model: string; replies: number; ms: number; inputTokens: number; outputTokens: number; costUsd: number; /** ticket 1167: replies that reported no cost (left out of costUsd, never counted as 0). */ unknownCost?: number }
/**
 * ticket 187: the models a chat has used, from its loaded turns (model, time, tokens, cost are already on each turn's usage):
 * per real model, newest used first. Turns without a model (read back from a terminal) are not counted: never a wrong model.
 */
const EMPTY_USED: ModelUse[] = [];
const modelsHit = new WeakMap<Message, { len: number; prev: Message | undefined; last: Message; used: ModelUse[] }>();

export function modelsUsed(messages: readonly Message[], agent?: string): ModelUse[] {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  if (!head || !last) return EMPTY_USED;
  const hit = head ? modelsHit.get(head) : undefined;
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (!hasUsage(hit.last) && !hasUsage(last)))) {
    if (hit.last !== last) modelsHit.set(head, { len, prev, last, used: hit.used });
    return hit.used;
  }
  const by = new Map<string, ModelUse>();
  const order: string[] = [];
  for (const m of withCorrectedCosts(messages, agent)) {
    for (const p of m.parts) {
      if (p.type !== 'usage' || !p.model) continue;
      const cur = by.get(p.model) ?? { model: p.model, replies: 0, ms: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
      by.set(p.model, { ...cur, replies: cur.replies + 1, ms: cur.ms + p.durationMs, inputTokens: cur.inputTokens + p.inputTokens, outputTokens: cur.outputTokens + p.outputTokens, costUsd: cur.costUsd + (p.costUsd ?? 0), ...(p.costUsd === null ? { unknownCost: (cur.unknownCost ?? 0) + 1 } : cur.unknownCost ? { unknownCost: cur.unknownCost } : {}) });
      const at = order.indexOf(p.model);
      if (at >= 0) order.splice(at, 1);
      order.unshift(p.model);
    }
  }
  const used = order.map((k) => by.get(k)!);
  if (head && last) modelsHit.set(head, { len, prev, last, used });
  return used;
}

/** ticket 147: the chat's account is billed per token (ACCOUNT_KIND_INFO / the host's metered check). Unknown = not. */
export function useMetered(sessionId: string | null | undefined): boolean {
  return useIdx((s) => {
    const profileId = sessionId ? s.sessions[sessionId]?.profileId : undefined;
    return profileId !== undefined && s.profiles.some((p) => p.id === profileId && p.metered === true);
  });
}

const usageHit = new WeakMap<Message, { len: number; prev: Message | undefined; last: Message; usage: Usage | null }>();

const hasUsage = (m: Message | undefined): boolean => !!m && m.parts.some((p) => p.type === 'usage');

/** The newest turn's usage: its running totals are the session's (the CLI reports them cumulatively). */
export function latestUsage(messages: readonly Message[]): Usage | null {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  const hit = head ? usageHit.get(head) : undefined;
  // A streamed token replaces the last message. Usage lands on its own row, so the previous reading stays.
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (!hasUsage(hit.last) && !hasUsage(last)))) {
    if (hit.last !== last) usageHit.set(head, { len, prev, last, usage: hit.usage });
    return hit.usage;
  }
  let usage: Usage | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const u = messages[i]?.parts.find((p): p is Usage => p.type === 'usage');
    if (u) { usage = u; break; }
  }
  if (head && last) usageHit.set(head, { len, prev, last, usage });
  return usage;
}
