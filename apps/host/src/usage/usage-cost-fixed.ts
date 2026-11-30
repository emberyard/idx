/**
 * IDX-1519: `usage_events` read with each Claude reply's cost corrected from the running totals the chat stored.
 *
 * Until this fix a resumed or forked Claude chat booked the whole session spend as its first reply's cost, because Claude Code
 * restores the session's earlier total into a resumed call (https://code.claude.com/docs/en/agent-sdk/cost-tracking, "Accumulate
 * costs across multiple calls") while the host started its baseline at 0. The tokens on those rows are right; only `cost_usd` is not.
 * Every usage message also kept `totalCostUsd` (that running total), so the exact reply cost is recomputed here, read-only, with no
 * migration: per chat in time order, a reply costs its total minus the previous total, or the whole total when the total went down
 * (the running total started over). A row with no stored total (other CLIs, a deleted chat, a reply that reported no cost) keeps
 * the figure it has. The same rule runs when a reply is written now, so new rows already agree with this.
 */
const COLUMNS = ['id', 'kind', 'feature_id', 'ts', 'day', 'cli', 'origin', 'model', 'requested_model', 'account_id', 'pool', 'metered', 'in_total', 'cache_read',
  'cache_write', 'out', 'reasoning', 'calls', 'cost_source', 'fast', 'effort', 'duration_ms', 'session_id', 'project_id', 'ticket_key'];

/** A sub-select to use in place of the table name: every column of `usage_events`, with `cost_usd` corrected. */
export const USAGE_EVENTS_FIXED = `(
  SELECT ${COLUMNS.map((c) => `ev.${c}`).join(', ')},
    CASE WHEN ev.cost_usd IS NULL OR fx.delta IS NULL OR fx.delta <= 0 THEN ev.cost_usd ELSE fx.delta END AS cost_usd
  FROM usage_events ev
  LEFT JOIN (
    SELECT id, ROUND(CASE WHEN tot >= COALESCE(prev, 0) THEN tot - COALESCE(prev, 0) ELSE tot END, 6) AS delta
    FROM (
      SELECT 'turn:' || m.id AS id, json_extract(j.value, '$.totalCostUsd') AS tot,
        LAG(json_extract(j.value, '$.totalCostUsd')) OVER (PARTITION BY m.session_id ORDER BY m.ts, m.rowid) AS prev
      FROM messages m
      JOIN sessions s ON s.id = m.session_id AND s.kind = 'claude'
      JOIN json_each(m.parts) j ON json_extract(j.value, '$.type') = 'usage'
      WHERE m.role = 'system' AND m.parts LIKE '%"type":"usage"%'
        AND typeof(json_extract(j.value, '$.totalCostUsd')) IN ('real', 'integer') AND json_extract(j.value, '$.totalCostUsd') > 0
    )
  ) fx ON fx.id = ev.id
)`;
