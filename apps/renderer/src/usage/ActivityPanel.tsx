import { ArrowDown, ArrowUp, ChevronRight, Download, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { USAGE_ACTIVITY } from '#config';
import { BRAND_COLOUR } from '@idx/protocol/brand-icons';
import type { ActivityGroupBy, ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens, formatUsd, relativeAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient } from '../store/context';
import { Button, Check, Segmented, toast } from '../ui';
import {
  buildQuery, changePercent, cliLabel, dayString, describeFilters, effectiveRange, groupOf, hasFilters, loadFilters, parseDay, rowName, saveFilters, sortRows,
  statusLabel, type ActivityFilters, type SortKey, type SortState,
} from './activityModel';

const A = USAGE_ACTIVITY;
const C = A.copy;
const NONE = '__none';

const SELECT = 'h-control-sm min-w-0 max-w-full rounded-control border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const nf = (n: number): string => n.toLocaleString('en-US');

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(SELECT, 'w-full')}>{children}</select>
    </label>
  );
}

function Toggle({ label, tip, checked, onChange }: { label: string; tip?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-1 text-sm" title={tip}>
      <Check checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      {label}
    </label>
  );
}

/** Short word over the figure. The protocol label stays on the title so a hover still says the full fact. */
const TILE_WORD: Record<string, string> = { out: 'Output', in: 'Input', cost: 'Cost', turns: 'Turns', chats: 'Chats', time: 'Time' };

/** One figure in a six-column strip. A long caveat is read by the tile (tests and screen readers) and printed once under the strip. */
function Tile({ id, label, value, sub, onClick, title }: { id: string; label: string; value: string; sub?: string | undefined; onClick?: (() => void) | undefined; title?: string | undefined }) {
  const quiet = value === C.notReported || value === '—';
  const word = TILE_WORD[id] ?? label;
  const body = (
    <>
      <span className="truncate text-xs text-muted-foreground" title={label}>{word}</span>
      <b className={cn('truncate text-lg tabular-nums', quiet && 'text-sm font-normal text-muted-foreground')}>{quiet ? <><span aria-hidden>—</span><span className="sr-only">{C.notReported}</span></> : value}</b>
      {sub ? (sub.length > 28 ? <span className="sr-only">{sub}</span> : <span className="truncate text-xs text-muted-foreground" title={sub}>{sub}</span>) : null}
    </>
  );
  const cls = 'flex min-w-16 shrink-0 flex-col gap-0.5 py-1 text-left';
  return onClick
    ? <button type="button" data-activity-tile={id} title={title} onClick={onClick} className={cn(cls, 'hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>{body}</button>
    : <div data-activity-tile={id} className={cls}>{body}</div>;
}

const tokenText = (n: number | null): string => (n === null ? C.notReported : formatTokens(n));
/** A figure cell: right-aligned, never wrapped; "Not reported" is quieter than a number. */
const num = (text: string, extra?: string): string => cn('whitespace-nowrap px-3 py-2 text-right tabular-nums', text === C.notReported && 'text-muted-foreground', extra);
const costText = (t: Pick<ActivityTotals, 'costCliUsd'>): string => (t.costCliUsd === null ? C.notReported : formatUsd(t.costCliUsd));
const timeText = (t: Pick<ActivityTotals, 'durationMs'>): string => (t.durationMs === null ? C.notReported : formatDuration(t.durationMs));
/** A missing figure is a dash. The words stay for the screen reader and for tests. */
function Figure({ text }: { text: string }) {
  if (text !== C.notReported) return text;
  return <><span aria-hidden>—</span><span className="sr-only">{C.notReported}</span></>;
}

function changeText(cur: number | null, prev: number | null, hasPrev: boolean): string | undefined {
  if (!hasPrev) return C.noPrevious;
  const p = changePercent(cur, prev);
  return p === null ? undefined : C.vsPrevious(p);
}

/** Claude: the brand orange its mark uses. Other known CLIs: their colour token. Any other CLI: a neutral grey. The legend names every CLI, so colour is never the only cue. */
const swatch = (cli: string): { background: string; opacity?: number } => {
  const id = cli === 'agy' ? 'antigravity' : cli;
  const brand = BRAND_COLOUR.claude;
  if (id === 'claude' && brand?.kind === 'flat') return { background: brand.fill };
  return A.accentClis.includes(id) ? { background: `var(--idx-cli-${id})` } : { background: 'var(--idx-muted-foreground)', opacity: A.neutralOpacity };
};

const dayLabel = (day: string): string => {
  const t = parseDay(day);
  return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }) : day;
};

/** Output tokens per day, stacked by CLI. A day where no turn reported output shows a dash, not an empty bar that reads as zero. */
function DayBars({ days }: { days: ActivityResult['days'] }) {
  const byDay = new Map<string, Array<{ cli: string; out: number | null }>>();
  for (const d of days) byDay.set(d.day, [...(byDay.get(d.day) ?? []), { cli: d.cli, out: d.out }]);
  const list = [...byDay.entries()];
  const clis = [...new Set(days.map((d) => d.cli))];
  const max = Math.max(1, ...list.map(([, v]) => v.reduce((n, x) => n + (x.out ?? 0), 0)));
  if (list.length < 2) return null;
  return (
    <section className="flex flex-col gap-2 border-b border-border pb-3" data-activity-days aria-label={C.daysTitle}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium">{C.daysTitle}</h3>
        <span className="flex-1" />
        <ul className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {clis.map((c) => <li key={c} className="flex items-center gap-1"><i aria-hidden className="size-2.5 rounded-sm" style={swatch(c)} />{cliLabel(c)}</li>)}
        </ul>
      </div>
      <ul className="flex h-28 items-end gap-1">
        {list.map(([day, parts]) => {
          const total = parts.reduce((n, x) => n + (x.out ?? 0), 0);
          const known = parts.some((x) => x.out !== null);
          const summary = known ? `${dayLabel(day)}: ${parts.filter((x) => x.out !== null).map((x) => `${cliLabel(x.cli)} ${formatTokens(x.out!)}`).join(', ')}` : `${dayLabel(day)}: ${C.notReported}`;
          return (
            <li key={day} title={summary} aria-label={summary} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
              <div className="flex w-full max-w-10 flex-1 flex-col-reverse justify-start overflow-hidden rounded-t-sm">
                {known ? parts.filter((x) => x.out !== null && x.out > 0).map((x) => <div key={x.cli} className="w-full" style={{ height: `${(x.out! / max) * 100}%`, ...swatch(x.cli), marginTop: 1 }} />) : <span className="text-center text-xs text-muted-foreground">-</span>}
              </div>
              <span className="w-full truncate text-center text-xs text-muted-foreground">{list.length > A.perDayLabelsMax ? day.slice(8) : dayLabel(day)}</span>
              <span className="sr-only">{total}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface Col { key: SortKey; label: string; right?: boolean }

function columnsFor(group: ActivityGroupBy): Col[] {
  const first: Col = { key: 'name', label: C.colName[group] };
  const nums: Col[] = [{ key: 'turns', label: C.colTurns, right: true }, { key: 'out', label: C.colOut, right: true }, { key: 'in', label: C.colIn, right: true }, { key: 'cost', label: C.colCost, right: true }, { key: 'time', label: C.colTime, right: true }];
  const last: Col = { key: 'last', label: C.colLast, right: true };
  return group === 'day' ? [first, ...nums] : [first, ...nums, last];
}

function SortHead({ col, sort, onSort }: { col: Col; sort: SortState | null; onSort: (k: SortKey) => void }) {
  const on = sort?.key === col.key;
  return (
    <th scope="col" aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('whitespace-nowrap px-3 py-2 font-normal', col.right && 'text-right', col.key === 'name' && 'sticky left-0 bg-background')}>
      <button type="button" onClick={() => onSort(col.key)} title={C.sortBy(col.label)} className={cn('inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on && 'text-foreground')}>
        {col.label}{on ? (sort!.dir === 'asc' ? <ArrowUp aria-hidden className="size-icon-sm" /> : <ArrowDown aria-hidden className="size-icon-sm" />) : null}
      </button>
    </th>
  );
}

function ChatRows({ rows, onOpen, now }: { rows: readonly ActivityRow[]; onOpen: (r: ActivityRow) => void; now: number }) {
  return (
    <div className="overflow-x-auto border-b border-border" data-activity-chats>
      <table className="w-full border-separate border-spacing-0 text-sm [&_td]:border-t [&_td]:border-border">
        <thead><tr className="text-left text-xs text-muted-foreground">
          <th scope="col" className="sticky left-0 bg-background px-3 py-2 font-normal">{C.colName.chat}</th><th scope="col" className="px-3 py-2 font-normal">{C.colState}</th>
          <th scope="col" className="px-3 py-2 text-right font-normal">{C.colOut}</th><th scope="col" className="px-3 py-2 text-right font-normal">{C.colCost}</th>
          <th scope="col" className="px-3 py-2 text-right font-normal">{C.colTime}</th><th scope="col" className="whitespace-nowrap px-3 py-2 text-right font-normal">{C.colLast}</th>
          <th scope="col" className="px-3 py-2"><span className="sr-only">{C.open}</span></th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const name = rowName('chat', r);
            const gone = r.label === null && r.status === null;
            const where = [r.projectName ?? C.unknown.project, cliLabel(r.cli ?? '')].join(' · ');
            return (
              <tr key={r.key} data-activity-chat={r.key} className="group hover:bg-hover">
                <td className="sticky left-0 max-w-52 bg-background px-3 py-2 group-hover:bg-hover">
                  <div className="truncate" title={name}>{name}</div>
                  <div className="truncate text-xs text-muted-foreground" title={where}>{where}</div>
                </td>
                <td className={cn('whitespace-nowrap px-3 py-2', r.status === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} data-activity-state={r.status ?? ''}>{r.status ? statusLabel(r.status) : ''}</td>
                <td className={num(tokenText(r.out))}><Figure text={tokenText(r.out)} /></td>
                <td className={num(costText(r))}><Figure text={costText(r)} /></td>
                <td className={num(timeText(r))}><Figure text={timeText(r)} /></td>
                <td className={num('x', 'text-muted-foreground')}>{relativeAge(now - r.lastTs)}</td>
                <td className="px-3 py-2 text-right">
                  <Button size="xs" variant="outline" disabled={gone || !r.projectId} aria-label={C.openLabel(name)} onClick={() => onOpen(r)}>{C.open}</Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ActivityPanel() {
  const client = useClient();
  const actions = useActions();
  const [filters, setFilters] = useState<ActivityFilters>(() => loadFilters(Date.now()));
  const [nonce, setNonce] = useState(0);
  const [sort, setSort] = useState<SortState | null>(null);
  const [all, setAll] = useState(false);
  const [drill, setDrill] = useState<{ row: ActivityRow; extra: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  const drillRef = useRef<HTMLElement | null>(null);
  useEffect(() => { saveFilters(filters); }, [filters]);
  const set = (patch: Partial<ActivityFilters>): void => { setFilters((f) => ({ ...f, ...patch })); setDrill(null); setAll(false); };

  const group = groupOf(filters);
  const query = useMemo(() => buildQuery(filters, Date.now()), [filters, nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const status = useAsync(() => client.call('usage.status', {}).catch(() => null), [client]);
  const data = useAsync(() => client.call('usage.activity', query), [client, JSON.stringify(query)]);
  const drillQuery = useMemo(() => (drill ? { ...query, groupBy: 'chat' as const, ...drill.extra } : null), [query, drill]);
  const drilled = useAsync(() => (drillQuery ? client.call('usage.activity', drillQuery) : Promise.resolve(null)), [client, JSON.stringify(drillQuery)]);
  useEffect(() => { if (drill) drillRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [drill, drilled.status]);

  const res = data.data ?? null;
  const now = Date.now();
  const projectName = (id: string): string => res?.options.project.find((p) => p.id === id)?.name ?? C.unknown.project;
  const sorted = useMemo(() => (res ? sortRows(res.rows, sort, group) : []), [res, sort, group]);
  const shown = all ? sorted : sorted.slice(0, A.rowsShown);
  const filterText = (extra: string[] = []): string => describeFilters(filters, Date.now(), projectName, extra);
  const onSort = (k: SortKey): void => setSort((s) => (s?.key === k ? (s.dir === 'desc' ? { key: k, dir: 'asc' } : null) : { key: k, dir: k === 'name' ? 'asc' : 'desc' }));
  const clis = useMemo(() => [...new Set([...(res?.options.cli ?? []), ...filters.cli])], [res, filters.cli]);

  const open = (r: ActivityRow): void => { if (r.projectId) void actions.openChat(r.projectId, r.key); };
  const openBehind = (r: ActivityRow): void => {
    if (group === 'chat') { open(r); return; }
    if (drill?.row.key === r.key) { setDrill(null); return; }
    const extra: Record<string, unknown> =
      group === 'cli' ? { cli: [r.key] } : group === 'project' ? { projectId: [r.key] } : group === 'model' ? { model: [r.key] }
        : { sinceMs: parseDay(r.key), untilMs: parseDay(r.key) + 86_400_000 };
    setDrill({ row: r, extra });
  };
  const exportAs = (format: 'csv' | 'json'): void => {
    setBusy(true);
    void client.call('usage.activityExport', { query, format, filterText: filterText() }).then(
      (r) => { toast({ title: C.exported(r.path) }); setBusy(false); },
      () => { toast({ title: C.exportFailed }); setBusy(false); },
    );
  };
  const toggleCli = (c: string): void => set({ cli: filters.cli.includes(c) ? filters.cli.filter((x) => x !== c) : [...filters.cli, c] });
  const reset = (): void => set({ cli: [], project: '', model: '', status: '', billing: '', errorsOnly: false, bypassOnly: false, longTurns: false, minCost: '' });
  const goChats = (patch: Partial<ActivityFilters> = {}): void => set({ view: 'chat', ...patch });

  const ledgerOff = status.data !== null && status.data.enabled === false;
  const nothingEver = res !== null && res.coverage?.rows === 0;
  const scope = res && res.coverage.imported > 0 ? C.scopeWithImports : C.scope;
  const t = res?.totals;
  const hasPrev = res?.previous != null;
  const custom = effectiveRange(filters) === 'custom';
  const rangeEditable = A.views.find((v) => v.id === filters.view)!.range === null;
  const label = (id: string): string => (id === '' ? C.unknown.model : id);

  return (
    <section className="flex flex-col gap-3" data-usage-activity aria-labelledby="usage-activity-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="usage-activity-title" className="section-title">{C.title}</h2>
        <span className="text-xs text-muted-foreground" title={C.scopeTip} data-testid="activity-scope">{scope}</span>
        <span className="flex-1" />
        <Button size="xs" variant="ghost-muted" onClick={() => setNonce((n) => n + 1)} aria-label={C.refresh} title={C.refresh}><RefreshCw aria-hidden className="size-icon-sm" /></Button>
        <Button size="xs" variant="outline" disabled={busy || !res || res.rows.length === 0} onClick={() => exportAs('csv')}><Download aria-hidden className="size-icon-sm" />{C.exportCsv}</Button>
        <Button size="xs" variant="ghost" disabled={busy || !res || res.rows.length === 0} onClick={() => exportAs('json')}>{C.exportJson}</Button>
      </div>
      {nothingEver || (t && t.turns > 0) ? null : <p className="text-xs text-muted-foreground">{C.lead}</p>}

      {nothingEver ? null : <div className="flex flex-wrap items-center gap-2">
        <Segmented label={C.viewsLabel} value={filters.view} onValueChange={(v) => set({ view: v })} options={A.views.map((v) => ({ value: v.id, label: v.label }))} />
        {rangeEditable ? (
          <span className="ml-auto flex items-center gap-2">
            <span className="text-xs text-muted-foreground">{C.rangeLabel}</span>
            <Segmented label={C.rangeLabel} value={filters.range} onValueChange={(v) => set({ range: v })} options={A.ranges.map((r) => ({ value: r.id, label: r.label }))} />
          </span>
        ) : null}
        {rangeEditable && custom ? (
          <span className="flex flex-wrap items-center gap-2 text-sm" data-activity-custom>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">{C.from}<input type="date" value={filters.from} max={dayString(now)} onChange={(e) => set({ from: e.target.value })} className={SELECT} aria-label={C.from} /></label>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">{C.to}<input type="date" value={filters.to} max={dayString(now)} onChange={(e) => set({ to: e.target.value })} className={SELECT} aria-label={C.to} /></label>
          </span>
        ) : null}
      </div>}

      {nothingEver ? null : <details className="group flex flex-col gap-2" data-activity-filters>
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">{<ChevronRight aria-hidden className="size-icon-sm text-muted-foreground transition-quick group-open:rotate-90" />}{C.filters}{hasFilters(filters) ? <span className="text-xs text-muted-foreground">On</span> : null}</summary>
        <div className="mt-2 flex flex-col gap-2">
        {clis.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={C.cli}>
            <span className="text-xs text-muted-foreground">{C.cli}</span>
            {clis.map((c) => {
              const on = filters.cli.includes(c);
              return <button key={c} type="button" aria-pressed={on} data-activity-cli={c} onClick={() => toggleCli(c)}
                className={cn('h-control-xs rounded-full border px-2.5 text-xs transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-hover')}>{cliLabel(c)}</button>;
            })}
          </div>
        ) : null}
        <div className="grid items-end gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(9rem, 1fr))' }}>
          <Select label={C.project} value={filters.project} onChange={(v) => set({ project: v })}>
            <option value="">{C.all}</option>
            {(res?.options.project ?? []).map((p) => <option key={p.id || NONE} value={p.id || NONE}>{p.name ?? C.unknown.project}</option>)}
          </Select>
          <Select label={C.model} value={filters.model} onChange={(v) => set({ model: v })}>
            <option value="">{C.all}</option>
            {(res?.options.model ?? []).map((m) => <option key={m || NONE} value={m || NONE}>{label(m)}</option>)}
          </Select>
          <Select label={C.status} value={filters.errorsOnly ? 'error' : filters.status} onChange={(v) => set({ status: v })}>
            <option value="">{C.all}</option>
            {Object.entries(A.statusNames).map(([k, v]) => <option key={k} value={k} disabled={filters.errorsOnly && k !== 'error'}>{v}</option>)}
          </Select>
          <Select label={C.billing} value={filters.billing} onChange={(v) => set({ billing: v as ActivityFilters['billing'] })}>
            <option value="">{C.all}</option><option value="plan">{C.billingPlan}</option><option value="metered">{C.billingMetered}</option>
          </Select>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground" title={C.spendTip}>
            {C.spendLabel}
            <span className="flex items-center gap-1"><span aria-hidden>{C.spendUnit}</span>
              <input aria-label={C.spendLabel} inputMode="decimal" value={filters.minCost} placeholder="0" onChange={(e) => set({ minCost: e.target.value })} className={cn(SELECT, 'w-20')} /></span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Toggle label={C.errorsOnly} tip={C.errorsOnlyTip} checked={filters.errorsOnly} onChange={(v) => set({ errorsOnly: v })} />
          <Toggle label={C.bypassOnly} tip={C.bypassOnlyTip} checked={filters.bypassOnly} onChange={(v) => set({ bypassOnly: v })} />
          <Toggle label={C.longTurns} tip={C.longTurnsTip(A.longTurnMinutes)} checked={filters.longTurns} onChange={(v) => set({ longTurns: v })} />
          <span className="flex-1" />
          {hasFilters(filters) ? <Button size="xs" variant="ghost" onClick={reset}><X aria-hidden className="size-icon-sm" />{C.clear}</Button> : null}
        </div>
        </div>
      </details>}

      {ledgerOff ? <p className="text-xs text-muted-foreground" data-testid="activity-ledger-off">{C.ledgerOffTitle}. {C.ledgerOff}</p> : null}

      {data.status === 'error' ? (
        <p className="flex flex-wrap items-center gap-2 text-sm text-error-foreground" role="alert" data-testid="activity-error">{C.failed(data.error ?? '')}<Button size="xs" variant="outline" onClick={data.retry}>{C.retry}</Button></p>
      ) : !res ? <p className="text-sm text-muted-foreground">{C.loading}</p> : nothingEver ? (
        <div data-testid="activity-empty" className="flex max-w-sm flex-col gap-1 pt-6">
          <p className="text-sm text-foreground">{C.emptyTitle}</p>
          <p className="text-xs text-muted-foreground">{C.empty}</p>
        </div>
      ) : (
        <div className={cn('flex flex-col gap-3', data.status === 'loading' && 'opacity-70')} data-activity-body aria-busy={data.status === 'loading'}>
          <div className="flex flex-wrap gap-x-6 gap-y-3 border-b border-border pb-3" data-activity-figures>
            <Tile id="out" label={C.tileOut} value={tokenText(t!.out)} sub={changeText(t!.out, res.previous?.out ?? null, hasPrev) === C.noPrevious ? undefined : changeText(t!.out, res.previous?.out ?? null, hasPrev)} />
            <Tile id="in" label={C.tileIn} value={tokenText(t!.inTotal)} />
            <Tile id="cost" label={C.tileCost} value={t!.costCliUsd === null ? '—' : costText(t!)}
              sub={t!.unpricedTurns > 0 ? C.costNote(t!.unpricedTurns) : undefined} />
            <Tile id="turns" label={C.tileTurns} value={nf(t!.turns)} sub={hasPrev ? changeText(t!.turns, res.previous?.turns ?? null, hasPrev) : undefined} />
            <Tile id="chats" label={C.tileChats} value={nf(t!.chats)} sub={t!.errorChats > 0 ? C.chatsWithErrors(t!.errorChats) : undefined} title={filters.view === 'chat' ? undefined : C.seeChats} onClick={filters.view === 'chat' ? undefined : () => goChats()} />
            <Tile id="time" label={C.tileTime} value={timeText(t!)}  />
          </div>
          {t!.unpricedTurns > 0 ? <p className="text-xs text-muted-foreground" data-testid="activity-cost-note">{C.costNote(t!.unpricedTurns)}</p> : null}

          <DayBars days={res.days} />

          {t!.turns === 0 ? (
            <div data-testid="activity-none" className="flex flex-wrap items-center gap-2 pt-2">
              <p className="text-sm text-muted-foreground">{C.emptyFiltered}</p>
              {hasFilters(filters) ? <Button size="xs" variant="outline" onClick={reset}>{C.clear}</Button> : null}
            </div>
          ) : (
            <>
              {group === 'chat' ? <ChatRows rows={shown} onOpen={open} now={now} /> : group === 'day' && shown.length < 2 ? null : (
                <div className="overflow-x-auto border-b border-border" data-activity-table={group}>
                  <table className="w-full border-separate border-spacing-0 text-sm [&_td]:border-t [&_td]:border-border">
                    <thead><tr className="text-left text-xs text-muted-foreground">{columnsFor(group).map((c) => <SortHead key={c.key} col={c} sort={sort} onSort={onSort} />)}</tr></thead>
                    <tbody>
                      {shown.map((r) => {
                        const name = rowName(group, r);
                        const on = drill?.row.key === r.key;
                        return (
                          <tr key={r.key} data-activity-row={r.key} className={cn('group hover:bg-hover', on && 'bg-hover')}>
                            <td className={cn('sticky left-0 max-w-80 bg-background px-3 py-2 align-top group-hover:bg-hover', on && 'bg-hover')}>
                              <button type="button" aria-expanded={on} title={name} onClick={() => openBehind(r)}
                                className="whitespace-normal break-words rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{group === 'day' ? dayLabel(r.key) : name}</button>
                            </td>
                            <td className={num('x')}>{nf(r.turns)}</td>
                            <td className={num(tokenText(r.out))}><Figure text={tokenText(r.out)} /></td>
                            <td className={num(tokenText(r.inTotal))}><Figure text={tokenText(r.inTotal)} /></td>
                            <td className={num(costText(r))} title={costText(r) === C.notReported ? C.notReported : r.unpricedTurns > 0 && r.costCliUsd !== null ? C.costNote(r.unpricedTurns) : undefined}>{costText(r) === C.notReported ? <Figure text={costText(r)} /> : <>{costText(r)}{r.unpricedTurns > 0 && r.costCliUsd !== null ? '*' : ''}</>}</td>
                            <td className={num(timeText(r))}><Figure text={timeText(r)} /></td>
                            {group !== 'day' ? <td className={num('x', 'text-muted-foreground')}>{relativeAge(now - r.lastTs)}</td> : null}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {group !== 'chat' && sorted.some((r) => r.unpricedTurns > 0 && r.costCliUsd !== null) ? <span className="text-xs text-muted-foreground" data-testid="activity-cost-foot">* {C.costFoot}</span> : null}
                {sorted.length > A.rowsShown ? <Button size="xs" variant="ghost" onClick={() => setAll(!all)}>{all ? C.showFewer : C.showMore(sorted.length - A.rowsShown)}</Button> : null}
                {res.rowCount > res.rows.length ? <span className="text-xs text-muted-foreground">{C.more(res.rowCount - res.rows.length)}</span> : null}
              </div>
            </>
          )}

          {drill ? (
            <section ref={drillRef} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3" data-activity-behind aria-label={C.behind(rowName(group, drill.row))}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{C.behind(group === 'day' ? dayLabel(drill.row.key) : rowName(group, drill.row))}</h3>
                <Button size="xs" variant="ghost" onClick={() => setDrill(null)}><X aria-hidden className="size-icon-sm" />{C.behindClose}</Button>
              </div>
              <p className="text-xs text-muted-foreground" data-testid="activity-filter-used">{C.filterUsed}: {filterText([group === 'day' ? dayLabel(drill.row.key) : `${C.colName[group]}: ${rowName(group, drill.row)}`])}</p>
              {drilled.status === 'error' ? <p className="text-sm text-error-foreground" role="alert">{C.failed(drilled.error ?? '')}</p>
                : !drilled.data ? <p className="text-sm text-muted-foreground">{C.loading}</p>
                  : drilled.data.rows.length === 0 ? <p className="text-sm text-muted-foreground">{C.behindEmpty}</p>
                    : <ChatRows rows={drilled.data.rows} onOpen={open} now={now} />}
            </section>
          ) : null}
        </div>
      )}
    </section>
  );
}
