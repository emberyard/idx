import { ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { TIME_LEDGER, UNITS, USAGE_TIMELINE } from '#config';
import { rangeOf, type TimeDay, type TimeGapKey, type TimeGroupRow } from '@idx/protocol/time-ledger';
import type { TimeSummary } from '../host/rpc';
import { formatDuration } from '../lib/format';
import { productName } from '../lib/productName';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { AsyncBoundary, Button, EmptyState, IconButton, Segmented, SkeletonList } from '../ui';
import { Card } from './parts';
import { WorklogCards } from './WorklogCards';
import { HowIUse } from './HowIUse';
import { useLab } from '../store/labs';

const C = TIME_LEDGER.copy;
type Span = 'day' | 'week';

const LANE_CLASS = { you: 'bg-primary', agents: 'bg-status-working', waits: 'bg-attn-needs' } as const;
const LANES = ['you', 'agents', 'waits'] as const;
const V = TIME_LEDGER.view;

/** "1h 5m" for a total. A stretch nobody measured is a hatched tile of its own, never a zero here. */
const dur = (ms: number): string => (ms < UNITS.secondMs ? '0s' : formatDuration(ms));
const share = (n: number): string => `${n * 100}%`;

/**
 * ticket 732 P2: "Where did my time go". One day or one week from the host's time ledger: your time, agents' time, time waiting on
 * you and review time, per project, chat, CLI and ticket; the stretches nobody measured (idle, locked, asleep, closed, recording
 * off, before recording began) are hatched and named, never shown as zero. Calm: one accent for you, the working colour for
 * agents, the needs-you colour only for waits.
 */
export function TimeView() {
  const client = useClient();
  const actions = useActions();
  const [span, setSpan] = useState<Span>('day');
  const [anchor, setAnchor] = useState(() => Date.now());
  const range = useMemo(() => rangeOf(span, anchor), [span, anchor]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), TIME_LEDGER.heartbeatMs);
    return () => clearInterval(t);
  }, []);
  const timelineOn = useLab(USAGE_TIMELINE.labId).state !== 'off';
  const data = useAsync(() => client.call('time.summary', range), [client, range.from, range.to, tick]);
  const isCurrent = range.from === rangeOf(span, Date.now()).from;
  const step = (d: number) => {
    const s = new Date(range.from);
    s.setDate(s.getDate() + d * (span === 'week' ? 7 : 1));
    setAnchor(s.getTime() + UNITS.minuteMs * UNITS.minutesPerHour); // an hour in, so a DST change never lands on the day before
  };
  const title = span === 'day'
    ? new Date(range.from).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })
    : `${new Date(range.from).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${new Date(range.to - 1).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
  return (
    <div className="flex flex-col gap-5" data-time-view data-span={span}>
      <div><Button size="sm" variant="ghost" data-testid="time-back" onClick={() => actions.openSettings('diagnostics')}>{C.backToDiagnostics}</Button></div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label={C.viewTitle} value={span} onValueChange={setSpan} options={[{ value: 'day', label: C.day }, { value: 'week', label: C.week }]} />
        <div className="flex items-center gap-0.5">
          <IconButton label={C.previous} size="sm" variant="ghost-muted" onClick={() => step(-1)}><ChevronLeft /></IconButton>
          <IconButton label={C.next} size="sm" variant="ghost-muted" disabled={isCurrent} onClick={() => step(1)}><ChevronRight /></IconButton>
        </div>
        <h2 className="min-w-0 truncate text-sm font-medium" data-time-range title={title}>{title}</h2>
        {!isCurrent ? <Button size="sm" variant="ghost" onClick={() => setAnchor(Date.now())}>{C.today}</Button> : null}
      </div>
      <AsyncBoundary status={data.status === 'loading' && data.data ? 'ready' : data.status} error={data.error} onRetry={data.retry} isEmpty={false} empty={null}
        skeleton={<SkeletonList rows={4} label={C.viewTitle} />} errorTitle={C.viewTitle}>
        {data.data ? <Body s={data.data} span={span} /> : null}
      </AsyncBoundary>
      {timelineOn ? <HowIUse /> : null}
    </div>
  );
}

function Body({ s, span }: { s: TimeSummary; span: Span }) {
  const t = s.totals;
  const limitMin = Math.round(s.idleLimitMs / UNITS.minuteMs);
  const nothing = t.focus + t.agent + t.wait === 0;
  const gapLine = (Object.entries(t.gaps) as Array<[TimeGapKey, number]>).filter(([, ms]) => ms >= UNITS.minuteMs).map(([k, ms]) => `${C.gapCause[k]} ${dur(ms)}`).join(' · ');
  const since = s.since === null ? C.neverRecorded : C.recordingSince(new Date(s.since).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }));
  return (
    <>
      <p className="text-xs text-muted-foreground" data-time-since>{[since, s.enabled ? null : C.off].filter(Boolean).join(' ')}</p>
      <div className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-5">
        <Tile id="focus" label={C.tiles.focus} ms={t.focus} hint={C.tileHint.focus(productName(), limitMin)} swatch={LANE_CLASS.you} />
        <Tile id="agent" label={C.tiles.agent} ms={t.agent} hint={t.agent > 0 && t.agentWall !== t.agent ? C.tileHint.agentWall(dur(t.agentWall)) : C.tileHint.agent} swatch={LANE_CLASS.agents} />
        <Tile id="wait" label={C.tiles.wait} ms={t.wait} hint={C.waits(t.waits, t.medianWaitMs === null ? null : dur(t.medianWaitMs))} swatch={LANE_CLASS.waits} />
        <Tile id="review" label={C.tiles.review} ms={t.review} hint={C.tileHint.review} />
        <Tile id="notMeasured" label={C.tiles.notMeasured} ms={t.notMeasured} hint={gapLine || C.tileHint.notMeasured} swatch="hatch-unmeasured border border-border" />
      </div>
      {t.agentOutput > 0 || t.restartClosed > 0 ? (
        <p className="text-2xs text-subtle-foreground">{[t.agentOutput > 0 ? C.outputBasis(dur(t.agentOutput)) : null, t.restartClosed > 0 ? C.restartClosed(t.restartClosed) : null].filter(Boolean).join(' · ')}</p>
      ) : null}
      <Lanes days={s.days} week={span === 'week'} />
      <WorklogCards ticketDays={s.ticketDays} />
      {nothing ? <EmptyState compact icon={Clock} title={C.empty} /> : <Groups s={s} />}
    </>
  );
}

function Tile({ id, label, ms, hint, swatch }: { id: string; label: string; ms: number; hint: string; swatch?: string | undefined }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2" data-time-tile={id} data-ms={Math.round(ms)}>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {swatch ? <span aria-hidden className={`size-2 shrink-0 rounded-full ${swatch}`} /> : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="text-lg font-semibold tabular-nums">{dur(ms)}</span>
      <span className="line-clamp-2 text-2xs text-subtle-foreground" title={hint}>{hint}</span>
    </div>
  );
}

/** One block per day: three thin lanes over the day's hours, the unmeasured stretches hatched behind them. */
function Lanes({ days, week }: { days: TimeDay[]; week: boolean }) {
  return (
    <section className="flex flex-col gap-2" aria-label={C.viewTitle}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-subtle-foreground" aria-hidden>
        {LANES.map((k) => <span key={k} className="flex items-center gap-1.5"><span className={`h-1.5 w-3 rounded-full ${LANE_CLASS[k]}`} />{C.lanes[k]}</span>)}
        <span className="flex items-center gap-1.5"><span className="hatch-unmeasured h-1.5 w-3 rounded-full border border-border" />{C.lanes.gaps}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {days.map((d) => <DayLanes key={d.day} d={d} label={week} />)}
      </div>
      <div aria-hidden className="flex gap-2 text-2xs text-subtle-foreground">
        {week ? <span className="w-12 shrink-0" /> : null}
        <div className="relative h-3 min-w-0 flex-1">
          {V.hourTicks.map((h) => <span key={h} className="absolute -translate-x-1/2 tabular-nums first:translate-x-0 last:-translate-x-full" style={{ left: share(h / V.hoursPerDay) }}>{String(h).padStart(2, '0')}</span>)}
        </div>
      </div>
    </section>
  );
}

function DayLanes({ d, label }: { d: TimeDay; label: boolean }) {
  const len = d.end - d.start;
  const pos = (s: number, e: number): CSSProperties => ({ left: share((s - d.start) / len), width: share(Math.max(V.minMark, (e - s) / len)) });
  const summary = `${d.day}: ${C.lanes.you} ${dur(d.focus)}, ${C.lanes.agents} ${dur(d.agent)}, ${C.lanes.waits} ${dur(d.wait)}, ${C.lanes.gaps} ${dur(d.notMeasured)}`;
  const day = new Date(d.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
  return (
    <div className="flex items-center gap-2" data-time-day={d.day}>
      {label ? <span className="w-12 shrink-0 truncate text-2xs text-muted-foreground tabular-nums" title={d.day}>{day}</span> : null}
      <div role="img" aria-label={summary} title={summary} className="relative min-w-0 flex-1 overflow-hidden rounded-md border border-border bg-well px-0 py-1">
        {d.lanes.gaps.map((g) => <span key={`g${g.s}`} data-time-gap={g.cause} title={`${C.gapCause[g.cause]} · ${dur(g.e - g.s)}`} className="hatch-unmeasured absolute inset-y-0" style={pos(g.s, g.e)} />)}
        {LANES.map((k) => (
          <div key={k} className="relative h-1.5 [&+&]:mt-1" data-time-lane={k} data-count={d.lanes[k].length}>
            {d.lanes[k].map(([s, e]) => <span key={s} className={`absolute inset-y-0 rounded-full ${LANE_CLASS[k]}`} style={pos(s, e)} />)}
          </div>
        ))}
      </div>
    </div>
  );
}

function Groups({ s }: { s: TimeSummary }) {
  const projects = useIdx((st) => st.projects);
  const sessions = useIdx((st) => st.sessions);
  const projectName = (id: string | null) => (id && projects[id] ? projects[id]!.name : C.noProject);
  const chatName = (r: TimeGroupRow) => (r.sessionId && sessions[r.sessionId] ? sessions[r.sessionId]!.title : C.unknownChat);
  const peak = Math.max(1, ...s.projects.map((p) => p.focus + p.agent + p.wait));
  return (
    <div className="grid grid-cols-1 gap-5 @4xl:grid-cols-2">
      <Group title={C.byProject}>
        <ul className="flex flex-col gap-2 p-3" data-time-group="projects">
          {s.projects.map((p) => (
            <li key={p.key} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate" title={projectName(p.projectId)}>{projectName(p.projectId)}</span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{`${dur(p.focus)} · ${dur(p.agent)} · ${dur(p.wait)}`}</span>
              </div>
              <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-muted">
                <span className={LANE_CLASS.you} style={{ width: share(p.focus / peak) }} />
                <span className={LANE_CLASS.agents} style={{ width: share(p.agent / peak) }} />
                <span className={LANE_CLASS.waits} style={{ width: share(p.wait / peak) }} />
              </div>
            </li>
          ))}
        </ul>
      </Group>
      <Group title={C.byChat}><Table rows={s.sessions.slice(0, V.chatRows)} name={chatName} id="sessions" /></Group>
      <Group title={C.byCli}><Table rows={s.clis} name={(r) => r.cli ?? ''} id="clis" /></Group>
      <Group title={C.byTicket}>{s.tickets.length > 0 ? <Table rows={s.tickets} name={(r) => r.ticketKey ?? ''} id="tickets" /> : <p className="p-3 text-xs text-muted-foreground">{C.noTicket}</p>}</Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex min-w-0 flex-col gap-2"><h3 className="section-title">{title}</h3><Card>{children}</Card></section>;
}

function Table({ rows, name, id }: { rows: TimeGroupRow[]; name: (r: TimeGroupRow) => string; id: string }) {
  const H = C.columns;
  return (
    <table className="w-full text-sm" data-time-group={id}>
      <thead className="text-left text-2xs text-subtle-foreground">
        <tr><th className="w-full px-3 py-1.5 font-normal">{H.name}</th><Th>{H.focus}</Th><Th>{H.agent}</Th><Th>{H.wait}</Th><Th>{H.review}</Th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-border">
            <td className="w-full max-w-0 truncate px-3 py-1.5" title={name(r)}>{name(r)}</td>
            <Td ms={r.focus} /><Td ms={r.agent} /><Td ms={r.wait} /><Td ms={r.review} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const Th = ({ children }: { children: ReactNode }) => <th className="whitespace-nowrap px-2 py-1.5 text-right font-normal">{children}</th>;
const Td = ({ ms }: { ms: number }) => <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono text-xs tabular-nums text-muted-foreground">{ms > 0 ? dur(ms) : '—'}</td>;
