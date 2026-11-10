import { useMemo, type ReactNode } from 'react';
import { TIME_LEDGER, UNITS } from '#config';
import type { TimeInsights, TimeStat } from '@idx/protocol/time-ledger';
import { formatDuration } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, Badge, SkeletonList } from '../ui';
import { ShowAllButton, useCappedList } from '../ui/ListControls';
import { Card, Section } from './parts';

const C = TIME_LEDGER.copy;
const I = TIME_LEDGER.insights;
const dur = (ms: number | null): string => (ms === null ? '—' : ms < UNITS.secondMs ? '0s' : formatDuration(ms));
const when = (ts: number): string => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const pct = (a: number, b: number): number => (b > 0 ? Math.round((a / b) * 100) : 0);

function range(): { from: number; to: number } {
  const d = new Date();
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (I.days - 1)).getTime();
  return { from, to };
}

/**
 * ticket 732 P5: Diagnostics history cards from the time ledger and the job and release history: turn timeline (with possibly-stuck turns),
 * background jobs that survive restarts, needs-you response times (Mac vs phone), releases and updates, and the share of each day measured.
 * One fetch for all five; times and ids only.
 */
export function HistoryCards({ range: wanted }: { range?: { from: number; to: number } } = {}) {
  const client = useClient();
  const r = useMemo(() => wanted ?? range(), [wanted?.from, wanted?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useAsync(() => client.call('time.insights', r), [client, r.from, r.to]);
  return (
    <AsyncBoundary status={data.status} error={data.error} onRetry={data.retry} isEmpty={false} empty={null} skeleton={<SkeletonList rows={2} label={C.turnsTitle} />} errorTitle={C.turnsTitle}>
      {data.data ? (
        <>
          <Section title={C.turnsTitle}><Turns d={data.data} /></Section>
          <Section title={C.jobsTitle}><Jobs d={data.data} /></Section>
          <Section title={C.waitsTitle}><Waits d={data.data} /></Section>
          <Section title={C.releasesTitle}><Releases d={data.data} /></Section>
          <Section title={C.coverageTitle}><Coverage d={data.data} /></Section>
        </>
      ) : null}
    </AsyncBoundary>
  );
}

function Blurb({ children }: { children: ReactNode }) {
  return <p className="px-4 pt-3 text-xs text-muted-foreground">{children}</p>;
}
const Th = ({ children, right = false }: { children: ReactNode; right?: boolean }) => <th className={`whitespace-nowrap px-3 py-1.5 font-normal ${right ? 'text-right' : 'text-left'}`}>{children}</th>;
const Td = ({ children, right = false, title }: { children: ReactNode; right?: boolean; title?: string | undefined }) => (
  <td className={`px-3 py-1.5 ${right ? 'whitespace-nowrap text-right type-meta tabular-nums text-muted-foreground' : 'max-w-0 truncate'}`} title={title}>{children}</td>
);

function useNames() {
  const sessions = useIdx((s) => s.sessions);
  return (id: string | null): string => (id && sessions[id] ? sessions[id]!.title : C.unknownChat);
}

function Turns({ d }: { d: TimeInsights }) {
  const name = useNames();
  const list = useCappedList(d.turns, { cap: I.shownRows, text: () => '', filterOver: Infinity });
  return (
    <Card>
      <Blurb>{C.turnsBlurb}</Blurb>
      {d.turns.length === 0 ? <p className="p-4 text-sm text-muted-foreground" data-diag-empty="turns">{C.turnsNone}</p> : (
        <table className="w-full text-sm" data-diag="turns">
          <thead className="text-xs text-muted-foreground"><tr><Th>{C.turnCols.start}</Th><Th right>{C.turnCols.took}</Th><Th>{C.turnCols.end}</Th><Th>{C.turnCols.chat}</Th><Th>{C.turnCols.cli}</Th></tr></thead>
          <tbody>
            {list.shown.map((t) => {
              const end = t.end === null ? C.turnsRunning : (C.turnEnd as Record<string, string>)[t.endCause ?? ''] ?? '';
              return (
                <tr key={t.id} className="border-t border-border" data-turn={t.id} data-stuck={t.stuck ? '1' : undefined}>
                  <Td>{when(t.start)}</Td>
                  <Td right>{dur((t.end ?? d.now) - t.start)}</Td>
                  <Td>{end}{t.stuck ? <> <Badge tone="neutral">{C.stuck}</Badge></> : null}</Td>
                  <Td title={name(t.sessionId)}>{name(t.sessionId)}</Td>
                  <Td>{t.cli ?? ''}</Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="px-2"><ShowAllButton list={list} noun="turns" /></div>
    </Card>
  );
}

function Jobs({ d }: { d: TimeInsights }) {
  const name = useNames();
  const list = useCappedList(d.jobs, { cap: I.shownRows, text: () => '', filterOver: Infinity });
  return (
    <Card>
      <Blurb>{C.jobsBlurb}</Blurb>
      {d.jobs.length === 0 ? <p className="p-4 text-sm text-muted-foreground" data-diag-empty="jobs">{C.jobsNone}</p> : (
        <table className="w-full text-sm" data-diag="jobs">
          <thead className="text-xs text-muted-foreground"><tr><Th>{C.jobCols.start}</Th><Th right>{C.jobCols.took}</Th><Th>{C.jobCols.outcome}</Th><Th>{C.turnCols.chat}</Th><Th>{C.jobCols.kind}</Th></tr></thead>
          <tbody>
            {list.shown.map((j) => (
              <tr key={j.id} className="border-t border-border" data-job={j.id}>
                <Td>{when(j.start)}</Td>
                <Td right>{dur((j.end ?? d.now) - j.start)}</Td>
                <Td>{j.end === null ? C.jobRunning : (C.jobOutcome as Record<string, string>)[j.outcome ?? ''] ?? j.outcome ?? ''}{j.stuck ? <> <Badge tone="neutral">{C.jobSelfMatch}</Badge></> : null}</Td>
                <Td title={name(j.sessionId)}>{name(j.sessionId)}</Td>
                <Td>{C.jobKind[j.kind]}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="px-2"><ShowAllButton list={list} noun="jobs" /></div>
    </Card>
  );
}

function StatRow({ label, s, id }: { label: string; s: TimeStat; id: string }) {
  return (
    <tr className="border-t border-border" data-wait-row={id}>
      <Td>{label}</Td><Td right>{s.n}</Td><Td right>{dur(s.median)}</Td><Td right>{dur(s.p90)}</Td>
    </tr>
  );
}

function Waits({ d }: { d: TimeInsights }) {
  const w = d.waits;
  const W = C.waitWhere;
  return (
    <Card>
      <Blurb>{C.waitsBlurb}</Blurb>
      <p className="px-4 pt-1 text-xs" data-wait-open>{w.oldestOpenSince === null ? C.waitsNoOpen : C.waitsOldest(dur(d.now - w.oldestOpenSince))}</p>
      {w.total.n === 0 ? <p className="p-4 text-sm text-muted-foreground" data-diag-empty="waits">{C.waitsNone}</p> : (
        <>
          <table className="w-full text-sm" data-diag="waits">
            <thead className="text-xs text-muted-foreground"><tr><Th>{C.waitsTitle}</Th><Th right>{C.waitsCount}</Th><Th right>{C.waitsMedian}</Th><Th right>{C.waitsP90}</Th></tr></thead>
            <tbody>
              <StatRow id="all" label="All" s={w.total} />
              <StatRow id="mac" label={W.mac} s={w.byWhere.mac} />
              <StatRow id="phone" label={W.phone} s={w.byWhere.phone} />
              <StatRow id="dismissed" label={W.dismissed} s={w.byWhere.dismissed} />
              <StatRow id="auto" label={W.auto} s={w.byWhere.auto} />
              {TIME_LEDGER.waitCauses.map((k) => <StatRow key={k} id={k} label={C.waitCause[k]} s={w.byCause[k]} />)}
            </tbody>
          </table>
          <table className="w-full text-sm" data-diag="waits-by-day">
            <thead className="text-xs text-muted-foreground"><tr><Th>{C.waitByDay}</Th><Th right>{C.waitsCount}</Th><Th right>{C.waitsMedian}</Th><Th right>{C.waitsP90}</Th></tr></thead>
            <tbody>
              {w.byDay.slice(0, I.days).map((x) => <StatRow key={x.day} id={x.day} label={x.day} s={{ n: x.n, median: x.median, p90: x.p90 }} />)}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}

function Releases({ d }: { d: TimeInsights }) {
  const list = useCappedList(d.releases, { cap: I.shownRows, text: () => '', filterOver: Infinity });
  return (
    <Card>
      <Blurb>{C.releasesBlurb}</Blurb>
      {d.releases.length === 0 ? <p className="p-4 text-sm text-muted-foreground" data-diag-empty="releases">{C.releasesNone}</p> : (
        <ul className="flex flex-col" data-diag="releases">
          {list.shown.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-border px-4 py-1.5 text-sm" data-release={r.kind}>
              <span className="min-w-0 truncate">
                <span className="font-medium">{C.releaseKind[r.kind]}</span> <span className="type-code">{r.version}</span>
                {r.fromVersion ? <span className="text-xs text-muted-foreground"> · {C.releaseFrom(r.fromVersion)}</span> : null}
                {r.kind === 'ready' && r.tookMs !== null ? <span className="text-xs text-muted-foreground"> · {C.releaseDownload(dur(r.tookMs))}</span> : null}
                {r.kind === 'installed' && r.tookMs !== null ? <span className="text-xs text-muted-foreground"> · {C.releaseRestart(dur(r.tookMs))}</span> : null}
                {r.kind === 'failed' && r.detail ? <span className="text-xs text-muted-foreground"> · {r.detail}</span> : null}
              </span>
              <span className="shrink-0 type-meta tabular-nums text-muted-foreground">{when(r.ts)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="px-2"><ShowAllButton list={list} noun="events" /></div>
    </Card>
  );
}

function Coverage({ d }: { d: TimeInsights }) {
  const days = [...d.coverage].reverse();
  return (
    <Card>
      <Blurb>{C.coverageBlurb}</Blurb>
      {days.length === 0 ? <p className="p-4 text-sm text-muted-foreground" data-diag-empty="coverage">{d.enabled ? C.coverageNone : C.off}</p> : (
        <ul className="flex flex-col gap-1.5 p-4" data-diag="coverage">
          {days.map((c) => (
            <li key={c.day} className="flex items-center gap-3 text-xs" data-coverage-day={c.day} data-measured={Math.round(c.measured)} data-elapsed={Math.round(c.elapsed)}>
              <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{c.day}</span>
              <div aria-hidden className="hatch-unmeasured h-2 min-w-0 flex-1 overflow-hidden rounded-full border border-border"><span className="block h-full bg-primary" style={{ width: `${pct(c.measured, c.elapsed)}%` }} /></div>
              <span className="w-12 shrink-0 text-right font-mono tabular-nums">{pct(c.measured, c.elapsed)}%</span>
              <span className="w-28 shrink-0 text-right font-mono tabular-nums text-muted-foreground">{C.coverageDay(dur(c.measured), dur(c.elapsed))}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
