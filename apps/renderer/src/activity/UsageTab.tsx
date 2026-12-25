import { USAGE_ACTIVITY } from '#config';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { ActivityQuery, ActivityRow } from '@idx/protocol/observability';
import type { UsageLedgerActivity, UsageLedgerHealth } from '@idx/protocol/schemas';
import { type ReactNode, useMemo, useState } from 'react';
import { formatTokens, formatUsd } from '../lib/format';
import { cn } from '../lib/cn';
import { useActions, useClient } from '../store/context';
import { Button, Card as KitCard, Segmented, toast, Truncate } from '../ui';
import { cliLabel, parseDay, rowName, type ActivityFilters } from '../usage/activityModel';
import { dayBars } from './costModel';
import { DataTable, type Column } from './parts';
import { RefreshLine } from './RefreshLine';
import { useLive } from './useLive';
import { barShare, cacheShare, coverageOf, ledgerParams, noThreads, numbersOf, tableOf } from './usageModel';
import { rangeWords } from './rangeModel';
import { Cell, Daily, nameCell } from './usageParts';
import { ProviderMark } from '../ui/ProviderMark';
import { LedgerHealth } from './LedgerHealth';

const T = ACTIVITY_TABS;
const A = USAGE_ACTIVITY;
const P = A.page;
const C = P.copy.cost;
const V = T.coverage;
const L = T.limits;
const tokenText = (v: number | null): string | null => (v === null ? null : formatTokens(v));

/** One of the four figures: the number first, its label under it. Not reported is said in words, never 0. */
function Figure({ id, label, value, note }: { id: string; label: string; value: string | null; note?: string }) {
  return (
    <KitCard padded={false} data-testid={`activity-number-${id}`} className="flex min-h-16 min-w-0 flex-col justify-center px-4 py-2">
      {value === null ? <span data-testid="stat-not-reported" className="type-stat text-muted-foreground">{T.numbers.notReported}</span> : <span className="type-stat tabular-nums text-foreground">{value}</span>}
      <span className="type-meta text-muted-foreground">{label}</span>
      {note ? <span data-testid="activity-cost-note" className="type-caption text-subtle-foreground">{note}</span> : null}
    </KitCard>
  );
}

/** A name with a thin bar under it: what the row wrote, as a share of everything written in the period. */
function NameWithBar({ name, pct, children }: { name: string; pct: number | null; children: React.ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col gap-1 py-1">
      {children}
      <span aria-hidden className="block h-0.5 w-full rounded-full bg-muted">
        {pct === null ? null : <span data-testid="activity-bar" data-pct={pct} aria-label={T.table.barLabel(name, pct)} role="img" className="block h-full rounded-full bg-foreground/60" style={{ width: `${pct}%` }} />}
      </span>
    </span>
  );
}

/** A day (YYYY-MM-DD) in words ("4 Nov 2026"). */
const dayWords = (d: string): string => { const t = parseDay(d); return Number.isFinite(t) ? rangeWords(t, t) : d; };

/** What the totals leave out (agents that report no tokens, the day the record begins). Always on the page: a total must not read as complete. */
function Gaps({ data }: { data: UsageLedgerActivity }) {
  const c = coverageOf(data);
  if (!c.notBefore && c.notReportedBy.length === 0) return null;
  return (
    <div data-testid="activity-gaps" className="flex min-w-0 flex-col gap-1 type-meta text-muted-foreground">
      {c.notBefore ? <p data-testid="activity-not-recorded">{T.range.notRecordedBefore(dayWords(c.notBefore))}</p> : null}
      {c.notReportedBy.length > 0 ? <p data-testid="activity-not-reported-by">{V.notReportedBy(c.notReportedBy.map(cliLabel).join(', '))}</p> : null}
    </div>
  );
}

/**
 * ticket 1595: what the figures cover, in words and never as 0: the first and last day with a reply (so a gap shows), and the older source on its own line (it may count a reply more than once, so it is never added to the figures above).
 */
function Coverage({ data }: { data: UsageLedgerActivity }) {
  const c = coverageOf(data);
  const o = c.older;
  if (!c.covered && !o) return null;
  return (
    <div data-testid="activity-coverage" className="flex min-w-0 flex-col gap-1 type-meta text-muted-foreground">
      {c.covered ? <p data-testid="activity-covered">{T.range.covered(rangeWords(parseDay(c.covered[0]), parseDay(c.covered[1])))}</p> : null}
      {o ? (
        <p data-testid="activity-older">
          {V.older(o.replies.toLocaleString('en-US'), o.out === null ? null : formatTokens(o.out), o.estimateUsd === null ? null : formatUsd(o.estimateUsd), c.notBefore ? dayWords(c.notBefore) : null, o.agents.map(cliLabel).join(', '))}
          {' '}<span className="text-subtle-foreground">{V.olderNote}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * ticket 1602: what was used. Four numbers (output tokens first, cost last and said to be a list-price estimate on a plan), one table with a switch
 * for what it adds up by, and the replies-per-day chart under it. It always shows the last figures: a later answer replaces them, a failed one
 * leaves them with one line.
 */
export function UsageTab({ filters, set, query, nonce, now, enabled, health, how, foot }: { filters: ActivityFilters; set: (p: Partial<ActivityFilters>) => void; query: ActivityQuery; nonce: number; now: number; enabled: boolean | null; health: UsageLedgerHealth | null; /** How Whole Mac figures are counted, when that scope is on. */ how: string | null; /** The Time toggle, on the foot row. */ foot: ReactNode }) {
  const client = useClient();
  const actions = useActions();
  const group = filters.group;
  const key = JSON.stringify(query);
  // ticket 1595: ONE question over the per-reply record (each reply counted once): rows, totals, the per-day bars and what the record covers.
  const res = useLive<UsageLedgerActivity>(() => client.call('usage.messages.activity', ledgerParams(query, group, now, A.rowsMax)), [client, key, group, nonce]);
  const [all, setAll] = useState(false);
  const [turning, setTurning] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const data = res.data;
  const nums = data ? numbersOf(data) : null;
  const view = useMemo(() => (data ? tableOf(data, all) : null), [data, all]);
  const open = (r: ActivityRow): void => { if (r.projectId) void actions.openChat(r.projectId, r.key); };
  const filterBy = (r: ActivityRow): void => {
    const v = r.key === '' ? '__none' : r.key;
    set(group === 'cli' ? { cli: [r.key], group: 'chat' } : group === 'account' ? { account: v, group: 'chat' } : group === 'project' ? { project: v, group: 'chat' } : group === 'model' ? { model: v, group: 'chat' } : {});
  };
  const turnOn = (): void => {
    setTurning(true);
    void client.call('settings.set', { usageTracking: true }).then(() => { setTurning(false); toast({ title: C.turnedOn }); res.retry(); }, () => { setTurning(false); toast({ title: C.turnOnFailed, tone: 'error' }); });
  };

  const totalOut = data?.totals.out ?? null;
  const cols: Column<ActivityRow>[] = [
    { id: 'name', label: T.table.name[group] ?? '', width: 'minmax(0,1fr)', sort: (r) => rowName(group, r).toLowerCase(),
      cell: (r) => <NameWithBar name={rowName(group, r)} pct={barShare(r, totalOut)}>{group === 'chat' || group === 'cli' || group === 'account' || group === 'project' ? nameCell(group, r, open, filterBy) : group === 'model' ? <span className="flex min-w-0 items-center gap-2"><ProviderMark model={r.key} name={rowName(group, r)} size="icon-sm" /><Truncate text={rowName(group, r)} /></span> : <Truncate text={rowName(group, r)} />}</NameWithBar> },
    { id: 'replies', label: T.table.replies, width: '5rem', right: true, sort: (r) => r.turns, cell: (r) => <span className="tabular-nums">{r.turns.toLocaleString('en-US')}</span> },
    { id: 'read', label: T.table.read, width: '6.5rem', right: true, sort: (r) => r.inTotal, cell: (r) => <Cell text={tokenText(r.inTotal)} /> },
    { id: 'written', label: T.table.written, width: '7rem', right: true, sort: (r) => r.out, cell: (r) => <Cell text={tokenText(r.out)} /> },
    { id: 'cache', label: T.table.cacheShare, width: '8rem', right: true, sort: (r) => r.cacheRead, cell: (r) => <Cell text={tokenText(r.cacheRead)} /> },
    { id: 'estimate', label: T.table.estimate, hint: T.table.estimateHint, width: '6.5rem', right: true, sort: (r) => r.costCliUsd, cell: (r) => <Cell text={r.costCliUsd === null ? null : formatUsd(r.costCliUsd)} /> },
  ];
  // ticket 2036: no column of dashes: the estimate stands only when some reply had a price; the line under the table says when none had.
  const priced = !data || data.totals.costCliUsd !== null;
  const shownCols = priced ? cols : cols.filter((c) => c.id !== 'estimate');
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null);
  const shown = useMemo(() => {
    const rows = view?.shown ?? [];
    const col = cols.find((c) => c.id === sort?.id);
    if (!sort || !col?.sort) return rows;
    const get = col.sort; const sign = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => { const x = get(a); const y = get(b); if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1; return (typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)) * sign; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, sort, group]);

  const empty = !!data && data.totals.turns === 0;
  const range = useMemo(() => ({ since: query.sinceMs, until: query.untilMs ?? now }), [query.sinceMs, query.untilMs, now]);
  const bars = useMemo(() => (data ? dayBars(data.days, range.since, range.until) : []), [data, range]);
  const t = data?.totals;

  return (
    <div data-testid="activity-usage" className="flex min-w-0 flex-col gap-8">
      <RefreshLine testId="activity-usage-status" updating={res.updating} failed={res.failed} onRetry={res.retry} />
      {enabled === false ? (
        <p className="flex flex-wrap items-center gap-3 type-ui text-muted-foreground" data-testid="activity-ledger-off">{C.recordingOff}<Button size="sm" variant="secondary" loading={turning} onClick={turnOn}>{C.turnOn}</Button></p>
      ) : null}
      {/* ticket 1899: nothing in the period = the one sentence below, not four zeros above it. */}
      {empty ? null : <section aria-label={T.numbers.out} data-testid="activity-numbers" className={cn('grid grid-cols-2 gap-3', priced ? '@2xl:grid-cols-4' : '@2xl:grid-cols-3')}>
        <Figure id="out" label={T.numbers.out} value={nums?.out == null ? null : formatTokens(nums.out)} />
        <Figure id="replies" label={T.numbers.replies} value={nums ? nums.replies.toLocaleString('en-US') : null} />
        <Figure id="chats" label={T.numbers.chats} value={nums ? nums.chats.toLocaleString('en-US') : null} />
        {/* ticket 2023: no empty tile: when no reply had a price the line under the table says so (never $0). */}
        {data && nums?.cost == null ? null : <Figure id="cost" label={T.numbers.cost} value={nums?.cost == null ? null : formatUsd(nums.cost)} {...(data ? { note: [data.ledger.planReplies > 0 ? T.numbers.costPlan : T.numbers.costList, data.ledger.guessedReplies ? T.numbers.guessed(data.ledger.guessedReplies) : null].filter(Boolean).join(' · ') } : {})} />}
      </section>}
      <section aria-label={T.by.label} className="flex min-w-0 flex-col gap-3">
        <div data-testid="activity-group" className="flex flex-wrap items-center gap-3">
          <Segmented look="flat" label={T.by.label} value={group} onValueChange={(g) => { set({ group: g as ActivityFilters['group'] }); setAll(false); setSort(null); }} options={T.by.options.map((o) => ({ value: o.id, label: o.label }))} />
        </div>
        {!data ? <p className="type-ui text-muted-foreground" aria-busy>{A.copy.loading}</p>
          : empty ? <p data-testid="activity-none" className="type-ui text-muted-foreground">{T.status.nothing}</p>
          : group === 'work' && noThreads(data) ? <p data-testid="activity-no-threads" className="type-ui text-muted-foreground">{T.by.workNote}</p>
          : (
            <>
              <KitCard padded={false} className="px-1">
                <DataTable label={T.by.label} testid="activity-breakdown-table" columns={shownCols} rows={shown} rowKey={(r) => r.key || '__none'} sort={sort} rowPx={44} rowProps={(r) => ({ 'data-row-key': r.key || '__none' })}
                  onSort={(id) => setSort((s) => (s?.id === id ? { id, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { id, dir: id === 'name' ? 'asc' : 'desc' }))}
                  footer={<>
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2"><span>{T.table.total}</span><span data-testid="activity-total-leaves" className="type-meta font-normal text-muted-foreground">{view!.totalsLine}</span></span>
                    <span className="text-right tabular-nums" data-testid="activity-total-turns">{t!.turns.toLocaleString('en-US')}</span>
                    <span className="text-right"><Cell text={tokenText(t!.inTotal)} /></span>
                    <span className="text-right" data-testid="activity-total-out"><Cell text={tokenText(t!.out)} /></span>
                    <span className="text-right"><Cell text={tokenText(t!.cacheRead)} /></span>
                    {priced ? <span className="text-right" data-testid="activity-total-cost"><Cell text={t!.costCliUsd === null ? null : formatUsd(t!.costCliUsd)} /></span> : null}
                  </>} />
              </KitCard>
              {view!.rows.length > T.table.shown ? (
                <div><Button size="sm" variant="ghost" data-testid="activity-show-more" onClick={() => setAll(!all)}>{all ? T.table.showFewer : T.table.showAll(view!.rows.length - T.table.shown)}</Button></div>
              ) : null}
            </>
          )}
      </section>
      {data && !empty && bars.length >= 2 && bars.filter((b) => b.turns > 0).length >= 2 ? <Daily bars={bars} forceTurns /> : null}
      {data ? <Gaps data={data} /> : null}
      {/* Says something only when recording is off or copying has stopped: records are being lost, so it is never folded away. */}
      <LedgerHealth health={health} now={now} onChangeLimit={() => actions.openSettings('data', { reveal: { key: 'usageArchiveCapGb' } })} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <p data-testid="activity-cost-line" className="mr-auto type-meta text-muted-foreground">{data && !empty && !priced ? (data.ledger.planReplies > 0 ? L.costNotOnPlan : C.noneReported) : null}</p>
        {foot}
        <Button size="sm" variant="quiet" aria-expanded={howOpen} data-testid="activity-how" onClick={() => setHowOpen(!howOpen)}>{L.howCounted}</Button>
      </div>
      {howOpen ? (
        <div data-testid="activity-how-text" className="flex min-w-0 flex-col gap-1 type-meta text-muted-foreground">
          {how ? <p>{how}</p> : null}
          {data && !empty && bars.length >= 2 && bars.filter((b) => b.turns > 0).length < 2 ? <p data-testid="activity-daily-sparse">{C.dailySparse(bars.filter((b) => b.turns > 0).length)}</p> : null}
          {data ? <Coverage data={data} /> : null}
        </div>
      ) : null}
    </div>
  );
}
