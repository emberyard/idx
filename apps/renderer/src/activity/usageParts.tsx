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
export function OutsideMark({ r }: { r: ActivityRow }) {
  if (r.outside === true) return <Tooltip label={M.outsideHint}><span data-testid="activity-outside" className="shrink-0 type-caption text-subtle-foreground">{M.outside}</span></Tooltip>;
  const n = r.outsideChats ?? 0;
  return n > 0 ? <Tooltip label={M.outsideCountHint(n)}><span data-testid="activity-outside" className="shrink-0 type-caption text-subtle-foreground">{M.outsideCount(n)}</span></Tooltip> : null;
}

export const costText = (v: number | null): string | null => (v === null ? null : formatUsd(v));

export function Cell({ text, tabular = true }: { text: string | null; tabular?: boolean }) {
  return text === null ? <NotReported dash /> : <span className={cn(tabular && 'tabular-nums')}>{text}</span>;
}

export function CliMark({ cli }: { cli: string }) {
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
export function Daily({ bars, forceTurns = false }: { bars: DayBar[]; forceTurns?: boolean }) {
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

/** Name cell: a chat shows its title with project · CLI under it; any other group shows the name. Chats open; other rows filter. */
export function nameCell(group: ActivityGroupBy, r: ActivityRow, onOpen: (r: ActivityRow) => void, onFilter: (r: ActivityRow) => void) {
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

