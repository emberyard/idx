import { ACCOUNTS, USAGE_BAR, USAGE_STRIP } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { Gauge } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { asOfText, resetText, usageIsStale, useAccountMeta, whenText } from '../accounts/meta';
import { meterTone } from '../accounts/parts';
import { Popover } from '../chat/ChatStatus';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { headlineWindow } from './barModel';
import { stripAccounts, type StripAccount, type StripWindow } from './stripModel';

const C = USAGE_STRIP.copy;

/** A window's bar with the "even pace" tick: where usage would stand if spread evenly over the window. */
const clampPct = (n: number): number => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

export function Bar({ w, className }: { w: StripWindow; className?: string }) {
  const p = w.percent ?? 0;
  const fill = clampPct(p);
  const pace = w.evenPace === undefined ? undefined : clampPct(w.evenPace);
  return (
    <span role="meter" aria-label={`${w.label} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={w.percent === undefined ? undefined : p}
      aria-valuetext={w.percent === undefined ? C.notReported : C.used(p)} data-testid="usage-bar" className={cn('relative h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-muted', className)}>
      {w.percent !== undefined ? <span className={cn('absolute inset-y-0 left-0 rounded-full', meterTone(p))} style={{ width: `${fill}%` }} /> : null}
      {pace !== undefined && w.evenPace !== undefined ? <span aria-hidden data-testid="even-pace" data-pace={w.evenPace} title={C.paceTick(w.evenPace)} className="absolute inset-y-0 w-px bg-foreground/70" style={{ left: `${pace}%` }} /> : null}
    </span>
  );
}

const iconOf = (profiles: readonly { id: string; kind?: string | undefined; provider: string }[], id: string) => {
  const p = profiles.find((x) => x.id === id);
  return brandIconForAccountKind(p?.kind ?? p?.provider);
};

const paceText = (w: StripWindow): string =>
  w.pace === 'ahead' ? C.ahead(Math.abs(w.paceGap ?? 0)) : w.pace === 'under' ? C.behind(Math.abs(w.paceGap ?? 0)) : w.pace === 'on' ? C.onPace : C.noPace;

/** One line of the strip: account, the weekly limit (or the 5-hour window) as a bar with its tick, the percentage and when it resets. */
function Line({ a, now, bar, icon }: { a: StripAccount; now: number; bar: boolean; icon: ReturnType<typeof brandIconForAccountKind> }) {
  const w = headlineWindow(a);
  if (!w) return null;
  const reset = resetText(w.resetsAt, now);
  return (
    <span data-strip-account={a.id} className="flex min-w-0 items-center gap-1.5">
      {icon ? <BrandIcon id={icon} size="icon-sm" /> : null}
      <span className="min-w-0 max-w-[40%] shrink truncate text-sidebar-foreground/90" title={a.label}>{a.label}</span>
      <span className="shrink-0 text-sidebar-subtle-foreground">{w.short}</span>
      {bar ? <Bar w={w} /> : null}
      <span className="shrink-0 tabular-nums">{w.reached ? 'limit' : w.percent !== undefined ? `${w.percent}%` : C.notReported}</span>
      {reset ? <span className="min-w-0 shrink truncate text-sidebar-subtle-foreground" data-testid="strip-reset">{reset}</span> : null}
      {usageIsStale(a.asOf, now) && a.asOf !== undefined ? <span data-testid="usage-as-of" className="shrink-0 text-sidebar-subtle-foreground">{ACCOUNTS.copy.usageStaleAsOf(asOfText(a.asOf, now))}</span> : null}
    </span>
  );
}

/**
 * ticket 626: the always-visible usage strip: each account the CLIs have reported on, its weekly limit (or the 5-hour window), when it resets
 * and an "even pace" tick. One button; the popover lists every window of every account, and says "Not reported by <CLI>" for a CLI that
 * gives no usage (never 0). Where it sits is Settings ▸ General ▸ Usage strip (sidebar footer, top bar, off).
 */
export function UsageStrip({ place }: { place: 'sidebar' | 'topbar' }) {
  const where = usePrefs((p) => p.usageStrip);
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_STRIP.tickMs);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const barOn = useLab(USAGE_BAR.labId).state !== 'off'; // ticket 747: the Usage bar (Labs) replaces this strip while it is on
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  if (barOn || where !== place || accounts.length === 0) return null;
  const shown = accounts.filter((a) => {
    const w = headlineWindow(a);
    return a.reported && w?.percent !== undefined;
  }).slice(0, USAGE_STRIP.stripAccounts);
  if (shown.length === 0) return null;
  const more = accounts.length - shown.length;
  const top = shown[0] ? headlineWindow(shown[0]) : undefined;
  const topbar = place === 'topbar';
  const summary = shown.length === 0 ? C.nothingYet
    : shown.map((a) => { const w = headlineWindow(a); return `${a.label} ${w?.short ?? ''} ${w?.percent !== undefined ? `${w.percent}%` : C.notReported}`; }).join(', ');
  return (
    <div data-testid="usage-strip" data-place={place} className={cn(topbar ? 'app-no-drag flex min-w-0 shrink items-center' : 'px-2 pb-1')}>
      <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={C.stripAria(C.title, summary)} title={C.stripAria(C.title, summary)}
        onClick={() => setOpen(!open)}
        className={cn('flex min-w-0 rounded-md text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          topbar ? 'h-control-sm items-center gap-2 px-2' : 'w-full flex-col gap-1 px-2.5 py-1.5 text-left')}>
        {shown.length === 0 ? (
          <span className="flex items-center gap-1.5"><Gauge aria-hidden className="size-icon-sm shrink-0" />{C.nothingYet}</span>
        ) : topbar ? (
          <>
            <Gauge aria-hidden className="size-icon-sm shrink-0" />
            {/* The top bar is one line: the first account in full, the rest counted. */}
            <Line a={shown[0]!} now={now} bar icon={iconOf(profiles, shown[0]!.id)} />
            {more > 0 ? <span className="shrink-0 tabular-nums">+{more}</span> : null}
          </>
        ) : (
          <>
            {shown.map((a) => <Line key={a.id} a={a} now={now} bar icon={iconOf(profiles, a.id)} />)}
            {more > 0 ? <span className="text-sidebar-subtle-foreground">+{more} more</span> : null}
          </>
        )}
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={C.popoverTitle}>
        <div data-testid="usage-strip-panel" className="flex flex-col gap-3 p-2">
          <p className="text-sm font-medium text-foreground">{C.popoverTitle}</p>
          {accounts.map((a) => (
            <section key={a.id} data-strip-detail={a.id} className="flex flex-col gap-1.5">
              <p className="flex items-baseline justify-between gap-2 text-xs"><span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">{(() => { const mark = iconOf(profiles, a.id); return mark ? <BrandIcon id={mark} size="icon-sm" /> : null; })()}<span className="truncate">{a.label}</span></span><span className="shrink-0 text-muted-foreground">{a.cli}</span></p>
              {!a.reported ? <p className="text-xs text-muted-foreground" data-testid="strip-not-reported">{a.planWindows ? C.notReported : C.notReportedBy(a.cli)}</p> : (
                <ul className="flex flex-col gap-2">
                  {a.windows.map((w) => (
                    <li key={w.id} data-usage-window={w.id} className="flex flex-col gap-1">
                      <span className="flex items-baseline justify-between gap-2 text-xs"><span className="truncate text-foreground">{w.label}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">{w.reached ? 'Limit reached' : w.percent !== undefined ? C.used(w.percent) : C.notReported}</span></span>
                      <Bar w={w} />
                      <span className="text-xs text-muted-foreground">
                        {w.resetsAt !== undefined ? `${C.resets} ${whenText(w.resetsAt, now)}` : `${C.resets}: ${C.notReported.toLowerCase()}`}
                        {` · ${paceText(w)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {a.asOf !== undefined ? <p className="text-xs text-muted-foreground">{C.asOf(asOfText(a.asOf, now))}</p> : null}
            </section>
          ))}
          <p className="text-xs text-muted-foreground">{C.asOfNote} {top ? '' : C.nothingYetHelp}</p>
        </div>
      </Popover>
    </div>
  );
}
