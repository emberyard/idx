import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { TIME_LEDGER, UNITS, USAGE_ACTIVITY, USAGE_TIMELINE } from '#config';
import { type TimeDay, type TimeGapKey, type TimeGroupRow } from '@idx/protocol/time-ledger';
import type { TimeSummary } from '../host/rpc';
import { formatDuration } from '../lib/format';
import { productName } from '../lib/productName';
import { useLive } from './useLive';
import { RefreshLine } from './RefreshLine';
import { useIdx, useClient } from '../store/context';
import { useLab } from '../store/labs';
import { EmptyState, Fold, SkeletonList, Tooltip, Truncate } from '../ui';
import { Clock } from 'lucide-react';
import { HowIUse } from './HowIUse';
import { HistoryCards } from './DiagnosticsHistory';
import { Card, DataTable, sortBy, type Column, type TableSort } from './parts';
import { activityDay, activityDayRange, activityLaneDay, axisLabels, rangeCrossesYear } from './dates';
import { agentWorkingMs, splitBeforeRecording, timeTiles } from './timeModel';
import { gapClass, TIME_SERIES_CLASS } from './timeSeries';
import { WorklogCards } from './WorklogCards';

const C = TIME_LEDGER.copy;
const T = USAGE_ACTIVITY.page.copy.time;
const P = USAGE_ACTIVITY.page;
const V = TIME_LEDGER.view;

const LANE_CLASS = { you: TIME_SERIES_CLASS.you, agents: TIME_SERIES_CLASS.agents, waits: TIME_SERIES_CLASS.waits } as const;
const LANES = ['you', 'agents', 'waits'] as const;
const LANE_MS = { you: 'focus', agents: 'agent', waits: 'wait' } as const;

/** "1h 5m" for a total. A stretch nobody measured is a hatched tile of its own, never a zero here. */
const dur = (ms: number): string => (ms < UNITS.secondMs ? '0s' : formatDuration(ms));
const share = (n: number): string => `${n * 100}%`;

/**
 * ticket 1165 (wave 4): Activity's Time region (it was Settings > Diagnostics > Time, "Where did my time go"). It follows the page range: Today shows
 * the day's lanes, 7 days the week's lanes, 30 days one bar per day. Tiles for your time, the agents', waits and review; the stretches nobody
 * measured (idle, locked, asleep, closed, recording off, before recording began) are hatched and named, never zero. Under them, closed folds:
 * by project / chat / CLI / ticket, worklog suggestions, how you use the app, history.
 */
export function TimeRegion({ from, to, nonce, regionRef }: { from: number; to: number; nonce: number; regionRef?: React.Ref<HTMLElement> }) {
  const client = useClient();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), TIME_LEDGER.heartbeatMs);
    return () => clearInterval(t);
  }, []);
  const timelineOn = useLab(USAGE_TIMELINE.labId).state !== 'off';
  // ticket 1602: the last figures stay while the next answer loads, and a failed refresh keeps them with one line (never an empty page).
  const data = useLive(() => client.call('time.summary', { from, to }), [client, from, to, tick, nonce]);
  const days = Math.max(1, Math.round((to - from) / (USAGE_TIMELINE.dayMs)));
  return (
    <div data-testid="activity-time" className="flex min-w-0 flex-col gap-4 scroll-mt-16">
      <span ref={regionRef as React.Ref<HTMLSpanElement>} aria-hidden className="hidden" />
      <RefreshLine testId="activity-time-status" updating={data.updating} failed={data.failed} onRetry={data.retry} />
      {data.data ? <Body s={data.data} days={days} from={from} to={to} timelineOn={timelineOn} /> : data.failed === null ? <SkeletonList rows={4} label={T.title} /> : null}
    </div>
  );
}

function Body({ s, days, from, to, timelineOn }: { s: TimeSummary; days: number; from: number; to: number; timelineOn: boolean }) {
  const t = s.totals;
  const limitMin = Math.round(s.idleLimitMs / UNITS.minuteMs);
  const measured = t.focus + t.agent + t.wait;
  const nothing = measured < UNITS.secondMs;
  const gapLine = (Object.entries(t.gaps) as Array<[TimeGapKey, number]>).filter(([k, ms]) => k !== 'before' && ms >= UNITS.minuteMs).map(([k, ms]) => `${C.gapCause[k]} ${dur(ms)}`).join(' · ');
  const since = s.since === null ? null : C.recordingSince(activityDay(s.since));
  const sinceLine = [since, s.enabled ? null : C.off].filter(Boolean).join(' ');
  const waitHint = [C.waits(t.waits, t.medianWaitMs === null ? null : dur(t.medianWaitMs)), t.wait > t.waitWall ? C.waitOnce : null].filter(Boolean).join(' · ');
  const tiles = {
    focus: { label: C.tiles.focus, ms: t.focus, hint: C.tileHint.focus(productName(), limitMin) },
    agent: { label: C.tiles.agent, ms: agentWorkingMs(t), hint: C.tileHint.agent },
    wait: { label: C.tiles.wait, ms: t.waitWall, hint: waitHint },
  };
  return (
    <>
      {sinceLine ? <p className="text-xs text-muted-foreground" data-time-since>{sinceLine}</p> : null}
      {nothing ? null : (
        <>
          <dl className="grid gap-x-6 gap-y-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 9rem), 1fr))' }}>
            {timeTiles({ focus: t.focus, agent: agentWorkingMs(t), wait: t.waitWall }).map((id) => <Tile key={id} id={id} {...tiles[id]} />)}
          </dl>
          {t.agentOutput > 0 || t.restartClosed > 0 || t.agent > t.agentWall ? (
            <p className="text-xs text-muted-foreground">{[t.agent > t.agentWall ? C.tileHint.agentHours(dur(t.agent)) : null, t.agentOutput > 0 ? C.outputBasis(dur(t.agentOutput)) : null, t.restartClosed > 0 ? C.restartClosed(t.restartClosed) : null].filter(Boolean).join(' · ')}</p>
          ) : null}
        </>
      )}
      {nothing ? <EmptyState compact testId="activity-time-empty" icon={Clock} title={!s.enabled ? T.recordingOffTitle : s.since === null ? T.nothingYet : T.empty} description={!s.enabled ? null : s.since === null ? C.neverRecordedHint : null} /> : days > TIME_LEDGER.view.laneDaysMax ? <PerDay days={s.days} since={s.since} gapTitle={gapLine || C.tileHint.notMeasured} showGaps={t.notMeasured - t.gaps.before >= UNITS.minuteMs} /> : <Lanes days={s.days} week={days > 1} since={s.since} gapTitle={gapLine || C.tileHint.notMeasured} showGaps={t.notMeasured - t.gaps.before >= UNITS.minuteMs} />}
      {/* One "Details" holds the breakdowns, the worklog, how the app is used and the history. */}
      <Fold id="activity-time-details" label="Details">
        <div className="flex flex-col pt-1">
          {nothing ? null : <Groups s={s} />}
          <Fold id="activity-time-worklog" label={T.worklog}><div className="pt-2"><WorklogCards ticketDays={s.ticketDays} /></div></Fold>
          {timelineOn ? <Fold id="activity-time-how" label={USAGE_TIMELINE.copy.section(productName())}><div className="pt-2"><HowIUse from={from} to={to} /></div></Fold> : null}
          <Fold id="activity-time-history" label={T.history}><div className="pt-2"><HistoryCards range={{ from, to }} /></div></Fold>
        </div>
      </Fold>
    </>
  );
}

function Tile({ id, label, ms, hint }: { id: string; label: string; ms: number; hint: string }) {
  return (
    <Tooltip bare label={hint}>
    <div className="flex min-w-0 flex-col gap-0.5" data-time-tile={id} data-ms={Math.round(ms)} aria-description={hint}>
      <dt className="type-meta text-muted-foreground">{label}</dt>
      <dd className="type-stat tabular-nums">{dur(ms)}</dd>
    </div>
    </Tooltip>
  );
}

/** One block per day: three thin lanes over the day's hours, the unmeasured stretches hatched behind them. */
function Lanes({ days, week, since, gapTitle, showGaps }: { days: TimeDay[]; week: boolean; since: number | null; gapTitle: string; showGaps: boolean }) {
  const { before, shown } = splitBeforeRecording(days, since);
  const crossesYear = rangeCrossesYear(days.map((d) => d.start));
  const dayName = (d: TimeDay): string => activityDay(d.start);
  const live = LANES.filter((k) => shown.some((d) => d[LANE_MS[k]] >= UNITS.secondMs));
  return (
    <section className="flex flex-col gap-2" aria-label={C.viewTitle}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-hidden>
        {live.map((k) => <span key={k} className="flex items-center gap-1.5"><span className={`h-1.5 w-3 rounded-full ${LANE_CLASS[k]}`} />{C.lanes[k]}</span>)}
        {showGaps ? <Tooltip bare label={gapTitle}><span className="flex items-center gap-1.5" data-time-legend="gaps"><span className={`h-1.5 w-3 rounded-full ${TIME_SERIES_CLASS.gaps}`} />{C.lanes.gaps}</span></Tooltip> : null}
        {/* Said once: the line below names whole days before recording; the chip is only for hours of a recorded day. */}
        {before.length === 0 && shown.some((d) => d.lanes.gaps.some((g) => g.cause === 'before')) ? <span className="flex items-center gap-1.5" data-time-legend="before"><span className={`h-1.5 w-3 rounded-sm border border-border ${gapClass('before')}`} />{C.gapCause.before}</span> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        {before.length > 0 ? (
          <p data-testid="activity-time-before" className="flex items-center gap-2 type-meta text-muted-foreground">
            <span aria-hidden className={`h-3 w-6 shrink-0 rounded-sm border border-border ${gapClass('before')}`} />
            {before.length === 1 ? dayName(before[0]!) : activityDayRange(before[0]!.start, before.at(-1)!.start)}: {C.gapCause.before}
          </p>
        ) : null}
        {shown.map((d) => <DayLanes key={d.day} d={d} label={week} lanes={live} crossesYear={crossesYear} />)}
      </div>
      <div aria-hidden className="flex gap-2 text-xs text-muted-foreground">
        {week ? <span className="w-28 shrink-0" /> : null}
        <div className="relative h-3 min-w-0 flex-1">
          {V.hourTicks.map((h) => <span key={h} className="absolute -translate-x-1/2 tabular-nums first:translate-x-0 last:-translate-x-full" style={{ left: share(h / V.hoursPerDay) }}>{String(h).padStart(2, '0')}</span>)}
        </div>
      </div>
    </section>
  );
}

function DayLanes({ d, label, lanes, crossesYear }: { d: TimeDay; label: boolean; lanes: readonly (typeof LANES)[number][]; crossesYear: boolean }) {
  const len = d.end - d.start;
  const pos = (s: number, e: number): CSSProperties => ({ left: share((s - d.start) / len), width: share(Math.max(V.minMark, (e - s) / len)) });
  const summary = `${activityDay(d.start)}: ${C.lanes.you} ${dur(d.focus)}, ${C.lanes.agents} ${dur(d.agent)}, ${C.lanes.waits} ${dur(d.wait)}`;
  const day = activityLaneDay(d.start, crossesYear);
  return (
    <div className="flex items-center gap-2" data-time-day={d.day}>
      {label ? <Tooltip bare label={activityDay(d.start)}><span className="w-28 shrink-0 whitespace-nowrap type-meta text-muted-foreground tabular-nums" aria-description={activityDay(d.start)}>{day}</span></Tooltip> : null}
      <Tooltip bare label={summary}>
      <div role="img" aria-label={summary} className="relative min-w-0 flex-1 overflow-hidden rounded-md border border-border bg-well px-0 py-1">
        {d.lanes.gaps.map((g) => <Tooltip key={`g${g.s}`} bare label={`${C.gapCause[g.cause]} · ${dur(g.e - g.s)}`}><span data-time-gap={g.cause} className={`absolute inset-y-0 ${gapClass(g.cause)}`} style={pos(g.s, g.e)} /></Tooltip>)}
        {(lanes.length > 0 ? lanes : LANES).map((k) => (
          <div key={k} className="relative h-1.5 [&+&]:mt-1" data-time-lane={k} data-count={d.lanes[k].length}>
            {d.lanes[k].map(([s, e]) => <span key={s} className={`absolute inset-y-0 rounded-full ${LANE_CLASS[k]}`} style={pos(s, e)} />)}
          </div>
        ))}
      </div>
      </Tooltip>
    </div>
  );
}

type Ms4 = Pick<TimeGroupRow, 'focus' | 'agent' | 'wait' | 'review'>;
const sum = (rows: readonly Ms4[], k: keyof Ms4): number => rows.reduce((n, r) => n + r[k], 0);
const ms = (v: number): string => (v > 0 ? dur(v) : '—');

/** A sortable table of time per project, chat, CLI or ticket. The totals row is the sum of the rows shown. */
function TimeTable({ id, label, rows, name }: { id: string; label: string; rows: readonly TimeGroupRow[]; name: (r: TimeGroupRow) => string }) {
  const [sort, setSort] = useState<TableSort | null>({ id: 'focus', dir: 'desc' });
  const H = C.columns;
  const cell = (k: keyof Ms4) => (r: TimeGroupRow) => <span className="text-muted-foreground tabular-nums">{ms(r[k])}</span>;
  const cols: Column<TimeGroupRow>[] = [
    { id: 'name', label: H.name, width: 'minmax(0,1fr)', sort: (r) => name(r).toLowerCase(), cell: (r) => <Truncate text={name(r)} /> },
    { id: 'focus', label: H.focus, width: '5.5rem', right: true, sort: (r) => r.focus, cell: cell('focus') },
    { id: 'agent', label: H.agent, width: '5.5rem', right: true, sort: (r) => r.agent, cell: cell('agent') },
    { id: 'wait', label: H.wait, width: '5.5rem', right: true, sort: (r) => r.wait, cell: cell('wait') },
    { id: 'review', label: H.review, width: '5.5rem', right: true, sort: (r) => r.review, cell: cell('review') },
  ];
  const col = cols.find((c) => c.id === sort?.id);
  const sorted = useMemo(() => sortBy(rows, col, sort?.dir ?? 'desc'), [rows, col, sort?.dir]);
  return (
    <DataTable label={label} testid={`activity-time-${id}`} columns={cols} rows={sorted} rowKey={(r) => r.key} sort={sort} maxHeightRem={P.timeTableMaxHeightRem} rowPx={P.timeTableRowPx}
      rowProps={(r) => ({ 'data-time-row': r.key })}
      onSort={(c) => setSort((s) => (s?.id === c ? { id: c, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { id: c, dir: c === 'name' ? 'asc' : 'desc' }))}
      footer={<><span>{T.total}</span>{(['focus', 'agent', 'wait', 'review'] as const).map((k) => <span key={k} className="text-right tabular-nums" data-total={k}>{ms(sum(rows, k))}</span>)}</>} />
  );
}

function Groups({ s }: { s: TimeSummary }) {
  const projects = useIdx((st) => st.projects);
  const sessions = useIdx((st) => st.sessions);
  const projectName = (id: string | null) => (id && projects[id] ? projects[id]!.name : C.noProject);
  const chatName = (r: TimeGroupRow) => (r.sessionId && sessions[r.sessionId] ? sessions[r.sessionId]!.title : C.unknownChat);
  const folds: Array<[string, string, readonly TimeGroupRow[], (r: TimeGroupRow) => string]> = [
    ['projects', T.byProject, s.projects, (r) => projectName(r.projectId)],
    ['sessions', T.byChat, s.sessions, chatName],
    ['clis', T.byCli, s.clis, (r) => r.cli ?? ''],
    ['tickets', T.byTicket, s.tickets, (r) => r.ticketKey ?? ''],
  ];
  return (
    <div className="flex min-w-0 flex-col" data-testid="activity-time-groups">
      {folds.map(([id, label, rows, name]) => (
        <Fold key={id} id={`activity-time-${id}`} label={<>{label}<span className="ml-1.5 tabular-nums text-muted-foreground">{rows.length}</span></>} disabled={rows.length === 0 && id === 'tickets'}>
          <div className="pt-2" data-time-group={id}>{rows.length === 0 ? <p className="p-3 type-meta text-muted-foreground">{C.noTicket}</p> : <Card><TimeTable id={id} label={label} rows={rows} name={name} /></Card>}</div>
        </Fold>
      ))}
    </div>
  );
}

/**
 * A 30-day range: one thin bar per day, your time, agents' and waits stacked, so a month reads at a glance without a month of lanes. Days before
 * recording began are hatched columns (said once under the legend), so the chart never shows a blank stretch that reads as "no work". The axis
 * names the first day, every few days and each month change; the month is its own line and is never cut.
 */
function PerDay({ days, since, gapTitle, showGaps }: { days: TimeDay[]; since: number | null; gapTitle: string; showGaps: boolean }) {
  const { before } = splitBeforeRecording(days, since);
  const beforeDays = new Set(before.map((d) => d.day));
  const peak = Math.max(1, ...days.map((d) => d.focus + d.agent + d.wait));
  const live = LANES.filter((k) => days.some((d) => d[LANE_MS[k]] >= UNITS.secondMs));
  const axis = axisLabels(days.map((d) => d.start + (d.end - d.start) / 2), USAGE_ACTIVITY.page.dailyLabelsMax);
  return (
    <section className="flex flex-col gap-2" aria-label={T.daily} data-testid="activity-time-perday">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 type-meta text-muted-foreground" aria-hidden>
        {live.map((k) => <span key={k} className="flex items-center gap-1.5"><span className={`h-1.5 w-3 rounded-full ${LANE_CLASS[k]}`} />{C.lanes[k]}</span>)}
        {showGaps ? <Tooltip bare label={gapTitle}><span className="flex items-center gap-1.5" data-time-legend="gaps"><span className={`h-1.5 w-3 rounded-full ${TIME_SERIES_CLASS.gaps}`} />{C.lanes.gaps}</span></Tooltip> : null}
      </div>
      {before.length > 0 ? (
        <p data-testid="activity-time-before" className="flex items-center gap-2 type-meta text-muted-foreground">
          <span aria-hidden className={`h-3 w-6 shrink-0 rounded-sm border border-border ${gapClass('before')}`} />
          {before.length === 1 ? activityDay(before[0]!.start) : activityDayRange(before[0]!.start, before.at(-1)!.start)}: {C.gapCause.before}
        </p>
      ) : null}
      <ul className="mb-9 flex h-24 items-end gap-0.5">
        {days.map((d, i) => {
          const isBefore = beforeDays.has(d.day);
          const tip = isBefore ? `${activityDay(d.start)}: ${C.gapCause.before}` : T.perDay(activityDay(d.start), `${C.lanes.you} ${dur(d.focus)}, ${C.lanes.agents} ${dur(d.agent)}, ${C.lanes.waits} ${dur(d.wait)}`);
          return (
            <Tooltip key={d.day} bare label={tip}>
            <li aria-label={tip} data-time-day={d.day} data-time-before={isBefore ? '' : undefined} className="relative flex h-full min-w-0 flex-1 flex-col-reverse justify-start">
              {isBefore ? <span aria-hidden className={`h-full w-full rounded-t-sm ${gapClass('before')}`} /> : (
                <div className="flex h-full min-h-0 w-full flex-col-reverse overflow-hidden rounded-t-sm">
                  <span className={LANE_CLASS.you} style={{ height: share(d.focus / peak) }} />
                  <span className={LANE_CLASS.agents} style={{ height: share(d.agent / peak) }} />
                  <span className={LANE_CLASS.waits} style={{ height: share(d.wait / peak) }} />
                </div>
              )}
              <span aria-hidden data-axis-day className="absolute -bottom-4 inset-x-0 text-center type-caption text-muted-foreground tabular-nums">{axis[i]!.day}</span>
              {axis[i]!.month ? <span aria-hidden data-axis-month className={`absolute -bottom-8 whitespace-nowrap type-caption text-muted-foreground ${i > days.length - 3 ? 'right-0' : 'left-0'}`}>{axis[i]!.month}</span> : null}
            </li>
            </Tooltip>
          );
        })}
      </ul>
    </section>
  );
}
