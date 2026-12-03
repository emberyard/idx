/**
 * IDX-1519: `usage_events` read with each Claude reply's cost corrected from the running totals the chat stored.
 *
 * Until the driver fix a resumed or forked Claude chat booked the whole session spend as its first reply's cost, because Claude Code
 * restores the session's earlier total into a resumed call (https://code.claude.com/docs/en/agent-sdk/cost-tracking, "Accumulate
 * costs across multiple calls") while the host started its baseline at 0. The tokens on those rows are right; only `cost_usd` is not.
 * Every usage message also kept `totalCostUsd` (that running total). This is the ONE cost rule of `correctedReplyCosts` in
 * `@idx/protocol/measured` written as SQL (a parity test runs both on the same chats): per chat in time order, a reply costs its total
 * minus the previous total, or the whole total when the total went down (the running total started over); the first reply keeps its
 * stored figure. A row with no stored total (other CLIs, a deleted chat, a reply that reported no cost) keeps the figure it has.
 *
 * The one-time repair (`cost-repair.ts`) rewrites the stored rows with that same rule and records each repaired chat in `cost_repair`.
 * A repaired chat passes through here untouched, so nothing is corrected twice, and once every chat is repaired this read touches no message.
 */
const COLUMNS = ['id', 'kind', 'feature_id', 'ts', 'day', 'cli', 'origin', 'model', 'requested_model', 'account_id', 'pool', 'metered', 'in_total', 'cache_read',
  'cache_write', 'out', 'reasoning', 'calls', 'cost_source', 'fast', 'effort', 'duration_ms', 'session_id', 'project_id', 'ticket_key'];

/** The sub-select to use in place of the table name: every column of `usage_events`, with `cost_usd` corrected for the chats not yet repaired. `only` limits the correction to one chat. */
export function usageEventsFixed(only?: string): string {
  const one = only === undefined ? '' : ` AND s.id = '${only.replace(/'/g, "''")}'`;
  return `(
  SELECT ${COLUMNS.map((c) => `ev.${c}`).join(', ')},
    CASE WHEN ev.cost_usd IS NULL OR fx.delta IS NULL OR fx.delta <= 0 THEN ev.cost_usd ELSE fx.delta END AS cost_usd
  FROM usage_events ev
  LEFT JOIN (
    SELECT id, CASE WHEN prev IS NULL THEN NULL ELSE ROUND(CASE WHEN tot >= prev THEN tot - prev ELSE tot END, 6) END AS delta
    FROM (
      SELECT 'turn:' || m.id AS id, json_extract(j.value, '$.totalCostUsd') AS tot,
        LAG(json_extract(j.value, '$.totalCostUsd')) OVER (PARTITION BY m.session_id ORDER BY m.ts, m.rowid) AS prev
      FROM sessions s
      JOIN messages m ON m.session_id = s.id
      JOIN json_each(m.parts) j ON json_extract(j.value, '$.type') = 'usage'
      WHERE s.kind = 'claude'${one} AND NOT EXISTS (SELECT 1 FROM cost_repair r WHERE r.session_id = s.id)
        AND m.role = 'system' AND m.parts LIKE '%"type":"usage"%'
        AND typeof(json_extract(j.value, '$.totalCostUsd')) IN ('real', 'integer') AND json_extract(j.value, '$.totalCostUsd') > 0
    )
  ) fx ON fx.id = ev.id
)`;
}

/** The sub-select for every chat (see `usageEventsFixed`). */
export const USAGE_EVENTS_FIXED = usageEventsFixed();
