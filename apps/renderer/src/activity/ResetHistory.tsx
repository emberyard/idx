import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { useMemo } from 'react';
import { COMPACT_TIME } from '#config';
import { useClient } from '../store/context';
import { activityDay } from './dates';
import { coverageNote, historyOf } from './resetsModel';
import { RefreshLine } from './RefreshLine';
import { useLive } from './useLive';

const H = ACTIVITY_TABS.history;
const day = (ms: number): string => `${COMPACT_TIME.weekdays[new Date(ms).getDay()]} ${activityDay(ms)}`;

/**
 * ticket 1602: "Used before each reset". Per account, the last eight ended weeks: when it reset, the share used at the last reading before the reset
 * ("at least N%" when that reading was more than an hour early) and what was left unused; one summary line per account. Read-only over the stored
 * readings; a week with no reading is not drawn, and where the readings begin is said.
 */
export function ResetHistory({ nonce, accounts, now }: { nonce: number; accounts: ReadonlyArray<{ id: string; label: string }>; now: number }) {
  const client = useClient();
  // The two weekly window ids of the stored history; one call each, so the many 5-hour rows never push a week out of the host's row limit.
  const res = useLive(() => Promise.all(['seven_day', 'weekly'].map((windowId) => client.call('usage.resets', { windowId, sinceMs: Date.now() - (H.weeks + 1) * 7 * 86_400_000, limit: 500 }))).then((l) => l.flatMap((x) => (Array.isArray(x) ? x : []))), [client, nonce]);
  const key = accounts.map((a) => a.id).join(',');
  const list = useMemo(() => (res.data ? historyOf(res.data, accounts.map((a) => a.id)) : []), [res.data, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (id: string): string => accounts.find((a) => a.id === id)?.label ?? id;
  // ticket 1899: no reading yet is not worth a heading; the section comes with its first week.
  if (res.data && res.data.length === 0 && !res.failed) return null;
  return (
    <section aria-label={H.title} data-testid="reset-history" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-3"><h2 className="section-title">{H.title}</h2><RefreshLine testId="reset-history-status" updating={res.updating && res.data === null} failed={res.failed} onRetry={res.retry} /></div>
      {res.data && list.length === 0 ? <p data-testid="reset-history-none" className="type-meta text-muted-foreground">{H.noWeeks}</p> : null}
      {list.map((a) => {
        const note = coverageNote(a);
        return (
          <div key={a.accountId} data-testid="reset-history-account" data-account={a.accountId} className="flex min-w-0 flex-col gap-1">
            <h3 className="card-title">{name(a.accountId)}</h3>
            {a.lines.length > 0 ? <p data-testid="reset-history-summary" className="type-meta text-muted-foreground">{H.summary(name(a.accountId), a.average ?? 0, a.high, a.low)}</p> : null}
            {a.lines.length > 0 ? (
              <div role="table" aria-label={`${H.title}: ${name(a.accountId)}`} className="min-w-0">
                <div role="row" className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] gap-x-4 px-2 pb-1 type-meta font-medium text-muted-foreground">
                  <span role="columnheader">{H.columns.reset}</span><span role="columnheader">{H.columns.used}</span><span role="columnheader">{H.columns.reading}</span><span role="columnheader">{H.columns.unused}</span>
                </div>
                {a.lines.map((l) => (
                  <div key={l.resetsAt} role="row" data-testid="reset-history-row" data-reset={l.resetsAt} className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] gap-x-4 border-t border-border px-2 py-1.5 type-ui tabular-nums">
                    <span role="cell">{day(l.resetsAt)}</span>
                    <span role="cell" data-testid="reset-history-used">{l.atLeast ? H.atLeast(l.usedPercent) : `${l.usedPercent}%`}</span>
                    <span role="cell" className="text-muted-foreground">{l.early}</span>
                    <span role="cell" data-testid="reset-history-unused" className="text-muted-foreground">{l.atLeast ? `${l.unusedPercent}% or less` : `${l.unusedPercent}%`}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {note ? <p data-testid="reset-history-since" className="type-meta text-muted-foreground">{H.none(day(note.since))}</p> : null}
          </div>
        );
      })}
    </section>
  );
}
