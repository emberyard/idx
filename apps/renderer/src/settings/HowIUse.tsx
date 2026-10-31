import { useMemo, useState } from 'react';
import { UNITS, USAGE_TIMELINE } from '#config';
import type { CoverageRow, HurdleKind, UsageTimeline } from '@idx/protocol/usage-timeline';
import { formatDuration } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, Button, Segmented, SkeletonList } from '../ui';
import { Card } from './parts';

import { productName } from '../lib/productName';

const C = USAGE_TIMELINE.copy;
const DAY_MS = USAGE_TIMELINE.dayMs;
const dur = (ms: number): string => (ms < UNITS.secondMs ? '0s' : formatDuration(ms));
const dayText = (ts: number): string => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const whenText = (ts: number): string => `${dayText(ts)} ${new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;

/**
 * ticket 540: "How I use <product>", under the time view (Settings > Diagnostics > Time) while Labs > Usage timeline is on. A weekday-by-hour
 * map of your own time, time by project, CLI and part of the app, what you have used or never opened, and where things got in the way or
 * flowed. Local only. A feature never seen is "Never opened", and counting starts when the switch does: nothing before it is guessed.
 */
export function HowIUse() {
  const client = useClient();
  const [days, setDays] = useState<number>(USAGE_TIMELINE.defaultDays);
  // The range ends at the next midnight so the request is stable while the page is open; the host reads the spans again on a re-open.
  const range = useMemo(() => {
    const end = new Date();
    end.setHours(USAGE_TIMELINE.heatmap.hours, 0, 0, 0);
    return { from: end.getTime() - days * DAY_MS, to: end.getTime() };
  }, [days]);
  const data = useAsync(() => client.call('usage.timeline', range), [client, range.from, range.to]);
  return (
    <section className="flex flex-col gap-4" data-how-i-use>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="section-title">{C.section(productName())}</h2>
        <span className="flex-1" />
        <Segmented label={C.section(productName())} value={String(days)} onValueChange={(v) => setDays(Number(v))} options={USAGE_TIMELINE.ranges.map((r) => ({ value: String(r.days), label: r.label }))} />
      </div>
      <p className="text-xs text-muted-foreground">{C.blurb}</p>
      <AsyncBoundary status={data.status === 'loading' && data.data ? 'ready' : data.status} error={data.error} onRetry={data.retry} isEmpty={false} empty={null}
        skeleton={<SkeletonList rows={3} label={C.section(productName())} />} errorTitle={C.section(productName())}>
        {data.data ? <Body t={data.data} /> : null}
      </AsyncBoundary>
    </section>
  );
}

function Body({ t }: { t: UsageTimeline }) {
  if (!t.on) return <p className="text-sm text-muted-foreground">{C.labOff}</p>;
  return (
    <>
      <p className="text-xs text-muted-foreground" data-how-since>
        {[t.since === null ? C.notCountingYet : C.countingSince(dayText(t.since)), t.recording ? null : C.recordingOff].filter(Boolean).join(' ')}
      </p>
      <Heatmap heat={t.heat} />
      <Rollups t={t} />
      <HurdlesAndWins t={t} />
      <Coverage rows={t.coverage} />
    </>
  );
}

/** Weekday rows by 24 hour columns; the cell's strength is its share of the busiest cell (the accent at a lower strength, never a new colour). */
function Heatmap({ heat }: { heat: number[][] }) {
  const peak = Math.max(0, ...heat.flat());
  return (
    <div className="flex flex-col gap-2" data-how-heatmap>
      <h3 className="section-title">{C.heatmapTitle}</h3>
      <Card>
        <div className="flex flex-col gap-2 p-3">
          <p className="text-xs text-muted-foreground">{peak === 0 ? C.heatmapNone : C.heatmapBlurb}</p>
          <div role="img" aria-label={C.heatmapTitle} className="flex flex-col gap-0.5">
            {heat.map((row, d) => (
              <div key={d} className="flex items-center gap-0.5" data-heat-row={d}>
                <span className="w-8 shrink-0 text-2xs text-subtle-foreground">{C.weekdays[d]}</span>
                {row.map((ms, h) => (
                  <span key={h} data-heat-cell={`${d}-${h}`} data-ms={Math.round(ms)} title={C.heatmapCell(C.weekdays[d] ?? '', h, Math.round(ms / UNITS.minuteMs))}
                    className="h-3 min-w-0 flex-1 rounded-sm bg-muted">
                    {ms > 0 ? <span className="block size-full rounded-sm bg-primary" style={{ opacity: Math.max(USAGE_TIMELINE.heatmap.minOpacity, ms / peak) }} /> : null}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}

function Rollups({ t }: { t: UsageTimeline }) {
  const projects = useIdx((s) => s.projects);
  const line = (you: number, agent: number): string => `${C.youLabel} ${dur(you)} · ${C.agentLabel} ${dur(agent)}`;
  const empty = t.projects.length === 0 && t.clis.length === 0 && t.surfaces.length === 0;
  if (empty) return null;
  return (
    <div className="flex flex-col gap-2" data-how-rollups>
      <h3 className="section-title">{C.rollupTitle}</h3>
      <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-3">
        <Card><List title={C.byProject} id="projects" rows={t.projects.map((p) => ({ key: p.projectId ?? '', name: p.projectId && projects[p.projectId] ? projects[p.projectId]!.name : C.noProject, value: line(p.you, p.agent) }))} /></Card>
        <Card><List title={C.byCli} id="clis" rows={t.clis.map((k) => ({ key: k.cli ?? '', name: k.cli ?? C.unknownCli, value: line(k.you, k.agent) }))} /></Card>
        <Card><List title={C.bySurface} id="surfaces" rows={t.surfaces.map((s) => ({ key: s.group, name: C.groupLabel[s.group], value: C.uses(s.uses) }))} /></Card>
      </div>
    </div>
  );
}

function List({ title, id, rows }: { title: string; id: string; rows: { key: string; name: string; value: string }[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 p-3" data-how-list={id}>
      <b className="text-xs text-muted-foreground">{title}</b>
      {rows.length === 0 ? <span className="text-xs text-subtle-foreground">{C.heatmapNone}</span> : (
        <ul className="flex flex-col gap-1">
          {rows.map((r) => (
            <li key={r.key} className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 truncate" title={r.name}>{r.name}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{r.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HurdlesAndWins({ t }: { t: UsageTimeline }) {
  const sessions = useIdx((s) => s.sessions);
  const name = (id: string | null): string => (id && sessions[id] ? sessions[id]!.title : C.unknownChat);
  const hurdles = t.hurdles.filter((h) => h.count > 0);
  return (
    <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-2">
      <section className="flex min-w-0 flex-col gap-2" data-how-hurdles>
        <h3 className="section-title">{C.hurdlesTitle}</h3>
        <Card>
          <div className="flex flex-col gap-2 p-3">
            {hurdles.length === 0 ? <p className="text-xs text-muted-foreground">{C.noneHurdles}</p> : hurdles.map((h) => (
              <div key={h.kind} data-hurdle={h.kind} className="flex flex-col gap-0.5">
                <span className="flex items-baseline justify-between gap-2 text-sm"><span>{C.hurdleKind[h.kind as HurdleKind]}</span><span className="text-xs tabular-nums text-muted-foreground">{C.hurdleCount(h.count)}</span></span>
                <ul className="flex flex-col text-2xs text-subtle-foreground">
                  {h.examples.map((e) => <li key={`${e.ts}-${e.sessionId}`} className="truncate" title={name(e.sessionId)}>{whenText(e.ts)} · {name(e.sessionId)} · {C.took(dur(e.ms))}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      </section>
      <section className="flex min-w-0 flex-col gap-2" data-how-wins>
        <h3 className="section-title">{C.winsTitle}</h3>
        <Card>
          <div className="flex flex-col gap-2 p-3">
            {t.wins.count === 0 ? <p className="text-xs text-muted-foreground">{C.noneWins}</p> : (
              <>
                <p className="text-sm" data-win-count={t.wins.count}>{C.winLine(t.wins.count)}</p>
                <ul className="flex flex-col text-2xs text-subtle-foreground">
                  {t.wins.examples.map((e) => <li key={`${e.ts}-${e.sessionId}`} className="truncate" title={name(e.sessionId)}>{whenText(e.ts)} · {name(e.sessionId)} · {C.took(dur(e.ms))}</li>)}
                </ul>
              </>
            )}
          </div>
        </Card>
      </section>
    </div>
  );
}

function Coverage({ rows }: { rows: CoverageRow[] }) {
  const [showNever, setShowNever] = useState(false);
  const count = (s: CoverageRow['state']): number => rows.filter((r) => r.state === s).length;
  const never = count('never');
  const shown = rows.filter((r) => r.state !== 'never' || showNever);
  return (
    <section className="flex flex-col gap-2" data-how-coverage>
      <h3 className="section-title">{C.coverageTitle}</h3>
      <p className="text-xs text-muted-foreground">{C.coverageBlurb(USAGE_TIMELINE.coverage.windowDays, USAGE_TIMELINE.coverage.usedMin)}</p>
      <div className="flex flex-wrap gap-3 text-sm">
        {(['used', 'rarely', 'never'] as const).map((s) => <span key={s} data-coverage-count={s}><b className="tabular-nums">{count(s)}</b> <span className="text-muted-foreground">{C.state[s]}</span></span>)}
      </div>
      <Card>
        {USAGE_TIMELINE.groups.map((g) => {
          const list = shown.filter((r) => r.group === g);
          if (list.length === 0) return null;
          return (
            <div key={g} className="flex flex-col gap-1 border-t border-border p-3 first:border-t-0" data-coverage-group={g}>
              <b className="text-xs text-muted-foreground">{C.groupLabel[g]}</b>
              <ul className="flex flex-col gap-0.5">
                {list.map((r) => (
                  <li key={r.id} data-coverage-row={r.id} data-state={r.state} className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate" title={r.label}>{r.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {C.state[r.state]}{r.state === 'never' ? '' : ` · ${C.uses(r.uses)}${r.lastTs !== null ? ` · ${C.lastUsed(whenText(r.lastTs))}` : ''}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </Card>
      {never > 0 ? <div><Button size="sm" variant="ghost" onClick={() => setShowNever(!showNever)} data-coverage-toggle>{showNever ? C.hideNever : C.showNever(never)}</Button></div> : null}
    </section>
  );
}
