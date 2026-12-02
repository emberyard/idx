import { USAGE_ACTIVITY } from '#config';
import type { ActivityQuery } from '@idx/protocol/observability';
import { formatTokens, formatUsd } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';

const S = USAGE_ACTIVITY.page.copy.stats;

/** One figure: the number first (the stat role), its label under it in quiet ink. A figure the ledger did not report says so, never 0. */
function Tile({ id, label, value, hint }: { id: string; label: string; value: string | null; hint?: string }) {
  return (
    <div data-testid={`activity-stat-${id}`} className="flex min-w-0 flex-col gap-1 border-l border-border pl-5 first:border-l-0 first:pl-0">
      {value === null ? <span className="type-ui text-muted-foreground">{S.notReported}</span> : <span className="type-stat tabular-nums text-foreground">{value}</span>}
      <span className="type-meta text-muted-foreground" {...(hint ? { 'aria-description': hint } : {})}>{label}</span>
      {hint ? <span className="type-caption text-subtle-foreground">{hint}</span> : null}
    </div>
  );
}

/**
 * ticket 1259: the period's headline figures at the top of Activity: cost, chats, replies and how long agents worked, from the same `usage.activity`
 * totals the Cost region reads (by CLI, so one small call). Nothing recorded = no tiles (the regions below say why).
 */
export function StatTiles({ query, nonce }: { query: ActivityQuery; nonce: number }) {
  const client = useClient();
  const res = useAsync(() => client.call('usage.activity', { ...query, groupBy: 'cli', limit: USAGE_ACTIVITY.rowsMax }), [client, JSON.stringify(query), nonce]);
  const t = res.data?.totals;
  if (!t || t.turns === 0) return null;
  return (
    <section aria-label={S.label} data-testid="activity-stats" className="grid grid-cols-2 gap-y-4 @2xl:grid-cols-4">
      {/* ticket 1259 round 2 (owner sweep): the figure is an estimate at pay-per-use prices; a subscription does not pay it, so it says so. */}
      <Tile id="cost" label={S.cost} hint={S.costHint} value={t.costCliUsd === null ? null : formatUsd(t.costCliUsd)} />
      <Tile id="chats" label={S.chats} value={t.chats.toLocaleString('en-US')} />
      <Tile id="replies" label={S.replies} value={t.turns.toLocaleString('en-US')} />
      <Tile id="out" label={S.out} value={t.out === null ? null : formatTokens(t.out)} />
    </section>
  );
}
