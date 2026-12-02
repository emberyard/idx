import { CHART_AXIS, MAC_ACTIVITY, USAGE_ACTIVITY } from '#config';
import type { ActivityGroupBy, ActivityQuery, ActivityResult, ActivityRow } from '@idx/protocol/observability';
import { useMemo, useState } from 'react';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens, formatUsd, relativeAge } from '../lib/format';
import { openPastChat } from '../recall/pastChat';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { BrandIcon } from '../ui/BrandIcon';
import { CircleAlert } from 'lucide-react';
import { Button, Chip, Segmented, TextLink, toast, Tooltip, Truncate } from '../ui';
import { changePercent, cliLabel, hasFilters, rowName, type ActivityFilters } from '../usage/activityModel';
import { activityDay, axisLabels } from './dates';
import { cliMarkId, cliOrder, cliSeriesClass, dayBars, filterChips, footerOf, isComplete, sharePercent, type DayBar } from './costModel';
import { FilterButton } from './FilterPopover';
import { Card, DataTable, NotReported, Region, sortBy, type Column, type TableSort } from './parts';

const A = USAGE_ACTIVITY;
const P = A.page;
const C = P.copy.cost;
const M = MAC_ACTIVITY.copy;
const tokenText = (v: number | null): string | null => (v === null ? null : formatTokens(v));

/** Ticket 1526: a quiet mark on a row of saved chats from outside the app, or a count where only some of the row's chats are. */
function OutsideMark({ r }: { r: ActivityRow }) {
  if (r.outside === true) return <Tooltip label={M.outsideHint}><span data-testid="activity-outside" className="shrink-0 type-caption text-subtle-foreground">{M.outside}</span></Tooltip>;
  const n = r.outsideChats ?? 0;
  return n > 0 ? <Tooltip label={M.outsideCountHint(n)}><span data-testid="activity-outside" className="shrink-0 type-caption text-subtle-foreground">{M.outsideCount(n)}</span></Tooltip> : null;
}

export const costText = (v: number | null): string | null => (v === null ? null : formatUsd(v));

function Cell({ text, tabular = true }: { text: string | null; tabular?: boolean }) {
  return text === null ? <NotReported dash /> : <span className={cn(tabular && 'tabular-nums')}>{text}</span>;
}

function CliMark({ cli }: { cli: string }) {
  const id = cliMarkId(cli);
  return id ? <BrandIcon id={id} size="icon-sm" /> : <span aria-hidden className="size-icon-sm shrink-0" />;
}

/** The round figure at or above `v` that a scale ends on (1, 2, 2.5 or 5 × a power of ten). */
export function niceCeil(v: number): number {
  if (!(v > 0)) return 0;
  const m = CHART_AXIS.base ** Math.floor(Math.log10(v));
  const step = CHART_AXIS.niceSteps.find((s) => s * m >= v) ?? CHART_AXIS.niceSteps[CHART_AXIS.niceSteps.length - 1]!;
  return step * m;
}

/** One bar per day, stacked by CLI in ink tiers. Hover or focus shows that day's cost and turns per CLI. A day with turns but no reported cost is a dash. */
function Daily({ bars, forceTurns = false }: { bars: DayBar[]; forceTurns?: boolean }) {
  const clis = cliOrder(bars);
  const max = niceCeil(Math.max(0, ...bars.map((b) => b.cost ?? 0)));
  // ticket 1183: when no turn in the range reported a cost, the bars show turns (the host's own count) and the title says so; a chart of dashes told nothing.
  // ticket 1526: with saved chats in the picture, a price exists only for the chats run here, so the bars count replies for every day.
  const byTurns = forceTurns || (max === 0 && bars.some((b) => b.turns > 0));
  const maxTurns = Math.max(1, ...bars.map((b) => b.turns));
  const stamp = (day: string): number => new Date(`${day}T12:00:00`).getTime();
  const label = (day: string): string => activityDay(stamp(day));
  const axis = axisLabels(bars.map((b) => stamp(b.day)), P.dailyLabelsMax);
  const tone = (c: string): string => cliSeriesClass(c, clis);
  return (
    <div data-testid="activity-daily" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="card-title">{byTurns ? C.dailyTurns : C.daily}</h3>
        <ul className="flex flex-wrap gap-x-3 type-meta text-muted-foreground">
          {clis.map((c) => <li key={c} className="flex items-center gap-1.5"><i aria-hidden className={cn('size-2.5 rounded-sm', tone(c))} />{cliLabel(c)}</li>)}
        </ul>
      </div>
      {/* ticket 1259 (pages): an honest scale. The top line is the highest day's figure, the middle is half of it, the bottom is zero; bars grow from zero. */}
      <div className="relative flex min-w-0 gap-2">
      <div aria-hidden data-testid="activity-daily-scale" className="flex w-14 shrink-0 flex-col justify-between pb-8 text-right type-caption tabular-nums text-subtle-foreground" style={{ height: `${P.dailyHeightRem}rem` }}>
        <span className="-translate-y-1/2">{byTurns ? maxTurns.toLocaleString('en-US') : formatUsd(max)}</span>
        <span>{byTurns ? Math.round(maxTurns / 2).toLocaleString('en-US') : formatUsd(max / 2)}</span>
        <span className="translate-y-1/2">{byTurns ? '0' : formatUsd(0)}</span>
      </div>
      <div className="relative min-w-0 flex-1">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between pb-8" style={{ height: `${P.dailyHeightRem}rem` }}>
        <span className="border-t border-dashed border-border" /><span className="border-t border-dashed border-border" /><span className="border-t border-border" />
      </div>
      <ul className="relative flex items-end gap-1 pb-4" style={{ height: `${P.dailyHeightRem}rem` }}>
        {bars.map((b, bi) => {
          const tip = b.turns === 0 ? C.noReplies : byTurns ? b.parts.map((p) => `${cliLabel(p.cli)} ${C.reply(p.turns)}`).join(', ') : b.cost === null ? C.dayNone : b.parts.filter((p) => p.cost !== null).map((p) => `${cliLabel(p.cli)} ${formatUsd(p.cost!)} · ${C.reply(p.turns)}`).join(', ');
          const summary = C.dayTip(label(b.day), tip);
          return (
            <li key={b.day} tabIndex={0} aria-label={summary} data-day={b.day} data-cost={b.cost ?? ''} className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 rounded-sm focus-ring">
              {/* ticket 1339: the day's tip is the kit Tooltip (portalled, kept in the window, never clipped by the chart). */}
              <Tooltip label={summary} className="flex min-h-0 w-full flex-1 flex-col items-center justify-end gap-1">
              <div className="flex w-full flex-1 flex-col-reverse justify-start overflow-hidden rounded-t-sm" style={{ maxWidth: `${P.dailyBarMaxRem}rem` }}>
                {byTurns ? clis.map((c) => {
                  const part = b.parts.find((p) => p.cli === c);
                  return part?.turns ? <div key={c} className={cn('w-full', tone(c))} style={{ height: `${(part.turns / maxTurns) * 100}%`, marginTop: 1 }} /> : null;
                })
                  : b.cost === null ? (b.turns > 0 ? <span className="pb-1 text-center type-caption text-muted-foreground">—</span> : null)
                  : clis.map((c) => {
                    const part = b.parts.find((p) => p.cli === c);
                    return part?.cost ? <div key={c} className={cn('w-full', tone(c))} style={{ height: `${(part.cost / max) * 100}%`, marginTop: 1 }} /> : null;
                  })}
              </div>
              </Tooltip>
              <span data-axis-day className="h-4 w-full text-center type-caption text-muted-foreground tabular-nums">{axis[bi]!.day}</span>
              {axis[bi]!.month ? <span data-axis-month className={cn('absolute -bottom-4 whitespace-nowrap type-caption text-muted-foreground', bi > bars.length - 3 ? 'right-0' : 'left-0')}>{axis[bi]!.month}</span> : null}
            </li>
          );
        })}
      </ul>
      </div>
      </div>
    </div>
  );
}

function ByCli({ res }: { res: ActivityResult }) {
  const [sort, setSort] = useState<TableSort | null>({ id: 'cost', dir: 'desc' });
  const total = res.totals.costCliUsd;
  const cols: Column<ActivityRow>[] = [
    { id: 'name', label: A.copy.colName.cli, width: 'minmax(0,1fr)', sort: (r) => cliLabel(r.key).toLowerCase(), cell: (r) => <span className="flex min-w-0 items-center gap-2"><CliMark cli={r.key} /><span className="truncate">{cliLabel(r.key)}</span><OutsideMark r={r} /></span> },
    { id: 'chats', label: C.chats, width: '4rem', right: true, sort: (r) => r.chats, cell: (r) => <span className="tabular-nums">{r.chats.toLocaleString('en-US')}</span> },
    { id: 'replies', label: C.turnsCol, width: '5rem', right: true, sort: (r) => r.turns, cell: (r) => <span className="tabular-nums">{r.turns.toLocaleString('en-US')}</span> },
    { id: 'out', label: M.outTokens, width: '5rem', right: true, sort: (r) => r.out, cell: (r) => <Cell text={tokenText(r.out)} /> },
    { id: 'share', label: C.share, width: '4.5rem', right: true, sort: (r) => sharePercent(r.costCliUsd, total), cell: (r) => { const s = sharePercent(r.costCliUsd, total); return <Cell text={s === null ? null : `${s}%`} />; } },
    { id: 'cost', label: C.cost, width: '5.5rem', right: true, sort: (r) => r.costCliUsd, cell: (r) => <Cell text={costText(r.costCliUsd)} /> },
  ];
  const col = cols.find((c) => c.id === sort?.id);
  const rows = useMemo(() => sortBy(res.rows, col, sort?.dir ?? 'desc'), [res.rows, col, sort?.dir]);
  const t = footerOf(res);
  return (
    <div data-testid="activity-by-cli" className="flex min-w-0 flex-col gap-2">
      <h3 className="card-title">{C.byCli}</h3>
      <Card>
        <DataTable label={C.byCli} testid="activity-by-cli-table" columns={cols} rows={rows} rowKey={(r) => r.key} sort={sort} rowProps={(r) => ({ 'data-cli': r.key })}
          onSort={(id) => setSort((s) => (s?.id === id ? { id, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { id, dir: id === 'name' ? 'asc' : 'desc' }))}
          footer={<><span>{C.total}</span><span className="text-right tabular-nums">{t.chats.toLocaleString('en-US')}</span><span className="text-right tabular-nums">{t.turns.toLocaleString('en-US')}</span><span className="text-right"><Cell text={tokenText(t.out)} /></span><span /><span className="text-right" data-testid="activity-by-cli-total"><Cell text={costText(t.costCliUsd)} /></span></>} />
      </Card>
    </div>
  );
}

/** Name cell: a chat shows its title with project · CLI under it; any other group shows the name. Chats open; other rows filter. */
function nameCell(group: ActivityGroupBy, r: ActivityRow, onOpen: (r: ActivityRow) => void, onFilter: (r: ActivityRow) => void) {
  const name = rowName(group, r);
  if (group === 'chat' && r.outside === true) {
    // Ticket 1526: a saved chat from outside the app opens in the Past chats reader (read-only); with no reader entry yet it just says so.
    const where = [r.projectName ?? A.copy.unknown.project, cliLabel(r.cli ?? '')].join(' · ');
    const shown = r.label ?? M.savedChat;
    return (
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <Tooltip label={r.openId ? shown : M.notOpenable}><TextLink tone="inherit" disabled={!r.openId} aria-label={M.openSaved(shown)} onClick={() => { if (r.openId) openPastChat(r.openId, 0); }} className="truncate no-underline hover:underline disabled:no-underline">{shown}</TextLink></Tooltip>
          <OutsideMark r={r} />
        </span>
        <Truncate text={where} className="type-meta text-muted-foreground" />
      </span>
    );
  }
  if (group === 'chat') {
    const where = [r.projectName ?? A.copy.unknown.project, cliLabel(r.cli ?? '')].join(' · ');
    return (
      <span className="flex min-w-0 flex-col">
        <Tooltip label={name}><TextLink tone="inherit" disabled={!r.projectId || (r.label === null && r.status === null)} aria-label={C.openChat(name)} onClick={() => onOpen(r)} className="truncate no-underline hover:underline disabled:no-underline">{name}</TextLink></Tooltip>
        <Truncate text={where} className="type-meta text-muted-foreground" />
      </span>
    );
  }
  return (
    <Tooltip label={name}>
      <TextLink tone="inherit" aria-label={C.filterRow(name)} onClick={() => onFilter(r)} className="flex min-w-0 items-center gap-2 no-underline hover:underline">
        {group === 'cli' ? <CliMark cli={r.key} /> : null}<span className="truncate">{name}</span>{r.outside === true || (r.outsideChats ?? 0) > 0 ? <OutsideMark r={r} /> : null}
      </TextLink>
    </Tooltip>
  );
}

function Breakdown({ res, group, filters, now, onRow, onOpen }: { res: ActivityResult; group: ActivityGroupBy; filters: ActivityFilters; now: number; onRow: (r: ActivityRow) => void; onOpen: (r: ActivityRow) => void }) {
  const [sort, setSort] = useState<TableSort | null>({ id: 'cost', dir: 'desc' });
  const [all, setAll] = useState(false);
  void filters;
  const cols: Column<ActivityRow>[] = [
    { id: 'name', label: A.copy.colName[group], width: 'minmax(0,1fr)', sort: (r) => rowName(group, r).toLowerCase(), cell: (r) => nameCell(group, r, onOpen, onRow) },
    { id: 'turns', label: C.turnsCol, width: '5rem', right: true, sort: (r) => r.turns, cell: (r) => <span className="tabular-nums">{r.turns.toLocaleString('en-US')}</span> },
    { id: 'out', label: M.outTokens, width: '5rem', right: true, sort: (r) => r.out, cell: (r) => <Cell text={tokenText(r.out)} /> },
    { id: 'time', label: C.time, hint: C.timeNote, width: '8.5rem', right: true, sort: (r) => r.durationMs, cell: (r) => <Cell text={r.durationMs === null ? null : formatDuration(r.durationMs)} /> },
    { id: 'cost', label: C.cost, width: '7rem', right: true, sort: (r) => r.costCliUsd, cell: (r) => (r.costCliUsd === null ? <NotReported dash /> : <Tooltip bare label={r.unpricedTurns > 0 ? A.copy.costNote(r.unpricedTurns) : ''}><span className="tabular-nums" aria-description={r.unpricedTurns > 0 ? A.copy.costNote(r.unpricedTurns) : undefined}>{formatUsd(r.costCliUsd)}{r.unpricedTurns > 0 ? '*' : ''}</span></Tooltip>) },
    { id: 'last', label: C.last, width: '6rem', right: true, sort: (r) => r.lastTs, cell: (r) => <span className="text-muted-foreground tabular-nums">{relativeAge(now - r.lastTs)}</span> },
  ];
  const col = cols.find((c) => c.id === sort?.id);
  const sorted = useMemo(() => sortBy(res.rows, col, sort?.dir ?? 'desc'), [res.rows, col, sort?.dir]);
  const shown = all ? sorted : sorted.slice(0, P.breakdownRows);
  const t = footerOf(res);
  const complete = isComplete(res);
  return (
    <>
      <Card>
        <DataTable label={C.breakdown} testid="activity-breakdown-table" columns={cols} rows={shown} rowKey={(r) => r.key || '__none'} sort={sort} rowProps={(r) => ({ 'data-row-key': r.key || '__none' })}
          onSort={(id) => setSort((s) => (s?.id === id ? { id, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { id, dir: id === 'name' ? 'asc' : 'desc' }))}
          footer={<>
            <span>{complete ? C.total : `${C.total} (${res.rowCount.toLocaleString('en-US')})`}</span>
            <span className="text-right tabular-nums" data-testid="activity-total-turns">{t.turns.toLocaleString('en-US')}</span>
            <span className="text-right"><Cell text={tokenText(t.out)} /></span>
            <span className="text-right"><Cell text={t.durationMs === null ? null : formatDuration(t.durationMs)} /></span>
            <span className="text-right" data-testid="activity-total-cost"><Cell text={costText(t.costCliUsd)} /></span>
            <span />
          </>} />
      </Card>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-meta text-muted-foreground">
        {sorted.length > P.breakdownRows ? <Button size="sm" variant="ghost" data-testid="activity-show-more" onClick={() => setAll(!all)}>{all ? C.showFewer : C.showMore(sorted.length - P.breakdownRows)}</Button> : null}
        {sorted.some((r) => r.unpricedTurns > 0 && r.costCliUsd !== null) ? <span data-testid="activity-cost-foot">{C.footNote}</span> : null}
        {!complete ? <span>{C.truncated(res.rowCount - res.rows.length)}</span> : null}
      </div>
    </>
  );
}

/**
 * ticket 1165 (wave 4): the Cost region. Headline (CLI-reported dollars), By CLI, Daily and the Breakdown with its group switch. Every number is the host's;
 * "Not reported" is shown where no turn reported it. It calls `usage.activity` twice in parallel (by CLI, and by the chosen group); the first call
 * also feeds the headline, the bars and the filter lists. A failing call shows its Retry inside this region only.
 */
/**
 * ticket 1352: whether the last answer had a Cost card to show. While the next answer loads, a page whose last answer was "nothing" draws no
 * "Loading…" card: that card vanished when the answer came, and Time below moved up 100 px at 1440 (live:states "jump").
 */
let lastShown: boolean | null = null;
/** For tests: forget the last answer. */
export function resetCostShape(): void { lastShown = null; }

export function CostRegion({ filters, set, query, nonce, now, enabled }: { filters: ActivityFilters; set: (p: Partial<ActivityFilters>) => void; query: ActivityQuery; nonce: number; now: number; enabled: boolean | null }) {
  const client = useClient();
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const group = filters.group;
  const base = useMemo(() => ({ ...query }), [query]);
  const byCli = useAsync(() => client.call('usage.activity', { ...base, groupBy: 'cli', limit: A.rowsMax }), [client, JSON.stringify(base), nonce]);
  const grouped = useAsync(() => (group === 'cli' ? Promise.resolve(null) : client.call('usage.activity', { ...base, groupBy: group, limit: A.rowsMax })), [client, JSON.stringify(base), group, nonce]);
  const cliRes = byCli.data;
  const groupRes = group === 'cli' ? cliRes : grouped.data;
  const groupState = group === 'cli' ? byCli : grouped;
  const [turning, setTurning] = useState(false);
  const accountName = (id: string): string => profiles.find((p) => p.id === id)?.label ?? A.copy.unknown.account;
  const projectName = (id: string): string => cliRes?.options.project.find((p) => p.id === id)?.name ?? A.copy.unknown.project;
  const chips = filterChips(filters, { project: projectName, account: accountName, cli: cliLabel });
  const t = cliRes?.totals;
  const nothingEver = !!cliRes && cliRes.coverage.rows === 0 && (cliRes.mac?.outsideChats ?? 0) === 0;
  const range = useMemo(() => ({ since: query.sinceMs, until: query.untilMs ?? now }), [query.sinceMs, query.untilMs, now]);
  const bars = useMemo(() => (cliRes ? dayBars(cliRes.days, range.since, range.until) : []), [cliRes, range]);
  const clear = (): void => set({ cli: [], account: '', ticket: '', project: '', model: '', status: '', billing: '', errorsOnly: false, bypassOnly: false, longTurns: false, minCost: '' });
  const open = (r: ActivityRow): void => { if (r.projectId) void actions.openChat(r.projectId, r.key); };
  const filterBy = (r: ActivityRow): void => {
    const v = r.key === '' ? '__none' : r.key;
    set(group === 'cli' ? { cli: [r.key], group: 'chat' } : group === 'account' ? { account: v, group: 'chat' } : group === 'project' ? { project: v, group: 'chat' } : group === 'model' ? { model: v, group: 'chat' } : {});
  };
  const turnOn = (): void => {
    setTurning(true);
    void client.call('settings.set', { usageTracking: true }).then(() => { setTurning(false); toast({ title: C.turnedOn }); byCli.retry(); }, () => { setTurning(false); toast({ title: C.turnOnFailed, tone: 'error' }); });
  };
  const change = t && cliRes?.previous != null ? changePercent(t.costCliUsd, cliRes.previous.costCliUsd) : null;
  // ticket 1183 r2: no data means no card (an empty "Cost" card with a Filter button over nothing says nothing).
  const noCard = enabled !== false && byCli.status !== 'error' && !!cliRes && (nothingEver || (t!.turns === 0 && !hasFilters(filters)));
  if (cliRes && byCli.status !== 'error') lastShown = !noCard;
  if (noCard) return null;
  if (enabled !== false && byCli.status !== 'error' && !cliRes && lastShown === false && !hasFilters(filters)) return null;
  return (
    <Region id="activity-cost" title={C.title}
      actions={<FilterButton filters={filters} set={set} options={cliRes?.options} profiles={profiles} onClear={clear} />}>
      {enabled === false ? (
        <p className="flex flex-wrap items-center gap-3 type-ui text-muted-foreground" data-testid="activity-ledger-off">{C.recordingOff}<Button size="sm" variant="secondary" loading={turning} onClick={turnOn}>{C.turnOn}</Button></p>
      ) : byCli.status === 'error' ? (
        <p role="alert" data-testid="activity-cost-error" className="flex flex-wrap items-center gap-2 type-ui text-danger-text"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{A.copy.failed(byCli.error ?? '')}<Button size="sm" variant="secondary" onClick={byCli.retry}>{A.copy.retry}</Button></p>
      ) : !cliRes ? (
        <p className="type-ui text-muted-foreground" aria-busy>{A.copy.loading}</p>
      ) : nothingEver || t!.turns === 0 && !hasFilters(filters) ? (
        <p className="type-ui text-muted-foreground" data-testid="activity-cost-empty">{C.empty}</p>
      ) : (
        <>
          <div className="flex flex-col gap-1" data-testid="activity-headline">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              {t!.costCliUsd === null ? <span className="type-ui text-muted-foreground" data-testid="activity-headline-cost"><NotReported /></span> : <b className="type-stat tabular-nums" data-testid="activity-headline-cost">{formatUsd(t!.costCliUsd)}</b>}
              <span className="type-ui text-muted-foreground tabular-nums">· {C.turns(t!.turns, t!.chats)}</span>
              {change !== null ? <span className="type-ui tabular-nums text-muted-foreground" data-testid="activity-change">{C.vs(change)}</span> : null}
            </div>
            {t!.costCliUsd === null && t!.turns > 0 ? <span className="type-meta text-muted-foreground">{C.noneReported}</span>
              : t!.unpricedTurns > 0 ? <span className="type-meta text-muted-foreground" data-testid="activity-unpriced">{C.unpriced(t!.unpricedTurns)}</span> : null}
          </div>
          {chips.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" data-testid="activity-chips">
              {chips.map((c) => <Chip key={c.id} variant="removable" size="sm" label={c.label} removeLabel={C.chipRemove(c.label)} onRemove={() => set(c.remove)} />)}
              <Button size="sm" variant="ghost" onClick={clear}>{C.clear}</Button>
            </div>
          ) : null}
          {t!.turns === 0 ? <p className="type-ui text-muted-foreground" data-testid="activity-none">{A.copy.emptyFiltered}</p> : (
            <>
              <div className="grid min-w-0 gap-6">
                <ByCli res={cliRes} />
                {bars.length < 2 ? null : bars.filter((b) => b.turns > 0).length >= 2 ? <Daily bars={bars} forceTurns={filters.scope === 'mac' && (cliRes.mac?.outsideChats ?? 0) > 0} />
                  : <p data-testid="activity-daily-sparse" className="type-meta text-muted-foreground">{C.dailySparse(bars.filter((b) => b.turns > 0).length)}</p>}
              </div>
              <div data-testid="activity-breakdown" className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="card-title">{C.breakdown}</h3>
                  <div data-testid="activity-group">
                    <Segmented label={C.breakdown} value={group} onValueChange={(g) => set({ group: g })} options={A.groups.map((g) => ({ value: g.id, label: g.label }))} />
                  </div>
                </div>
                {groupState.status === 'error' ? <p role="alert" className="flex flex-wrap items-center gap-2 type-ui text-danger-text"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{A.copy.failed(groupState.error ?? '')}<Button size="sm" variant="secondary" onClick={groupState.retry}>{A.copy.retry}</Button></p>
                  : !groupRes ? <p className="type-ui text-muted-foreground" aria-busy>{A.copy.loading}</p>
                    : <Breakdown res={groupRes} group={group} filters={filters} now={now} onRow={filterBy} onOpen={open} />}
              </div>
            </>
          )}
        </>
      )}
    </Region>
  );
}
