import { PRICE_TABLE } from '#config';
import { withCorrectedCosts } from '@idx/protocol/measured';
import type { Message } from '../host/rpc';

type Row = (typeof PRICE_TABLE.rows)[number];
export interface ChatTotals {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  /** Dollars: the CLI's own figure where it gave one, else the list-price estimate. */
  costUsd: number;
  /** Some of costUsd is an estimate from the price table. */
  estimated: boolean;
  /** Some of costUsd is the CLI's own figure. */
  reported: boolean;
  /** Replies whose model has no price on file and no CLI figure: left out of costUsd. */
  unpriced: number;
  /** The last model that was priced from the table, by name. */
  pricedAs: string | undefined;
  /** The last model that could not be priced. */
  unpricedModel: string | undefined;
}

const compiled = new Map<string, RegExp>();
/** The price row for a model id, or undefined (never a guess for an unknown model). */
export function priceRow(model: string | undefined): Row | undefined {
  if (!model) return undefined;
  return PRICE_TABLE.rows.find((r) => {
    let re = compiled.get(r.match);
    if (!re) { re = new RegExp(r.match, 'i'); compiled.set(r.match, re); }
    return re.test(model);
  });
}

/** Dollars for one reply from list prices: cached prompt tokens at the cached rate, thinking tokens as output. Undefined without a price row. */
export function estimateUsd(u: { model?: string | undefined; inputTokens: number; outputTokens: number; cacheReadTokens?: number | undefined; reasoningTokens?: number | undefined }, now: number): { usd: number; name: string } | undefined {
  const row = priceRow(u.model);
  if (!row) return undefined;
  const p = row.then && now >= Date.parse(row.then.from) ? row.then : row;
  const cached = Math.min(u.cacheReadTokens ?? 0, u.inputTokens);
  const usd = ((u.inputTokens - cached) * p.in + cached * p.cached + (u.outputTokens + (u.reasoningTokens ?? 0)) * p.out) / PRICE_TABLE.perTokens;
  return { usd, name: row.name };
}

const EMPTY_TOTALS: ChatTotals = { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, estimated: false, reported: false, unpriced: 0, pricedAs: undefined, unpricedModel: undefined };
const totalsHit = new WeakMap<Message, { len: number; prev: Message | undefined; last: Message; totals: ChatTotals }>();
const hasUsagePart = (m: Message | undefined): boolean => !!m && m.parts.some((p) => p.type === 'usage');

/** Everything this chat's loaded replies used, summed. A reply with a CLI-reported cost keeps it; one without is priced from the table when it can be. */
export function chatTotals(messages: readonly Message[], now: number, agent?: string): ChatTotals {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const prev = len > 1 ? messages[len - 2] : undefined;
  if (!head || !last) return EMPTY_TOTALS;
  const hit = head ? totalsHit.get(head) : undefined;
  // A streamed sentence does not change the sum. Price-table dates move by the day, not by the token.
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (!hasUsagePart(hit.last) && !hasUsagePart(last)))) {
    if (hit.last !== last) totalsHit.set(head, { len, prev, last, totals: hit.totals });
    return hit.totals;
  }
  const t: ChatTotals = { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, estimated: false, reported: false, unpriced: 0, pricedAs: undefined, unpricedModel: undefined };
  for (const m of withCorrectedCosts(messages, agent)) {
    for (const p of m.parts) {
      if (p.type !== 'usage') continue;
      t.turns += 1;
      t.inputTokens += p.inputTokens;
      t.outputTokens += p.outputTokens;
      // ticket 1167: null = the CLI reported no cost (Codex never does): it is unknown, never 0. It is priced from the table only when the model has a row, else counted in `unpriced` (left out, and said so).
      if (p.costUsd !== null && p.costUsd > 0) { t.costUsd += p.costUsd; t.reported = true; continue; }
      const e = estimateUsd(p, now);
      if (e) { t.costUsd += e.usd; t.estimated = true; t.pricedAs = e.name; } else { t.unpriced += 1; t.unpricedModel = p.model; }
    }
  }
  if (head && last) totalsHit.set(head, { len, prev, last, totals: t });
  return t;
}
