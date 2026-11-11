import { ACCOUNTS, USAGE_ABSENT, USAGE_BAR, USAGE_SAMPLES, USAGE_STRIP, usageAbsentCommand } from '#config';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { asOfText, resetText, usageIsStale, useAccountMeta, whenText } from '../accounts/meta';
import { meterTone } from '../accounts/parts';
import { Popover } from '../chat/ChatStatus';
import { cn } from '../lib/cn';
import { Loader } from '../ui/Loader';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { bestNow, checkedAt, checkedText, headlineWindow, newestCheck } from './barModel';
import { setUsagePanelOpen, useUsagePanel } from './usagePanel';
import { stripAccounts, type StripAccount, type StripWindow } from './stripModel';

const C = USAGE_BAR.copy;
const S = USAGE_STRIP.copy;

/** A window's bar with the even-pace marker. Same meaning as the strip's: where usage would stand if spread evenly over the window. */
const clampPct = (n: number): number => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

function Bar({ w, className }: { w: StripWindow; className?: string }) {
  const p = w.percent ?? 0;
  const fill = clampPct(p);
  const pace = w.evenPace === undefined ? undefined : clampPct(w.evenPace);
  return (
    <span role="meter" aria-label={`${w.label} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={w.percent === undefined ? undefined : p}
      aria-valuetext={w.percent === undefined ? S.notReported : S.used(p)} data-testid="usage-bar-meter" className={cn('relative h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-muted', className)}>
      {w.percent !== undefined ? <span className={cn('absolute inset-y-0 left-0 max-w-full rounded-full', meterTone(p))} style={{ width: `${fill}%` }} /> : null}
      {pace !== undefined && w.evenPace !== undefined ? <span aria-hidden data-testid="usage-bar-even-pace" data-pace={w.evenPace} title={S.paceTick(w.evenPace)} className="absolute inset-y-0 w-px bg-foreground/70" style={{ left: `${pace}%` }} /> : null}
    </span>
  );
}

const paceText = (w: StripWindow): string =>
  w.pace === 'ahead' ? S.ahead(Math.abs(w.paceGap ?? 0)) : w.pace === 'under' ? S.behind(Math.abs(w.paceGap ?? 0)) : w.pace === 'on' ? S.onPace : S.noPace;

/** A CLI with no plan window. Its stored check is "we cannot read one", which is expected, not a failure. */
const absentCommand = (a: StripAccount): string | undefined => (a.planWindows ? undefined : usageAbsentCommand(a.cli));

/** Claude answered, and the answer had no 5-hour window. */
const noFiveHour = (a: StripAccount): boolean => a.planWindows && a.reported && a.windows.some((w) => w.id === 'seven_day' || w.id === 'five_hour') && !a.windows.some((w) => w.role === 'session');

/** One account on the bar: name, its weekly limit (or the 5-hour window), percent and when it resets. A real failed check shows the failure in words. A CLI that cannot report a plan window stays calm. */
function Item({ a, now, compact = false }: { a: StripAccount; now: number; compact?: boolean }) {
  const w = headlineWindow(a);
  const failed = a.check?.ok === false ? a.check.failure : undefined;
  const absent = absentCommand(a);
  if (!w) {
    if (absent !== undefined) {
      return (
        <span data-bar-account={a.id} data-testid="usage-bar-absent" title={`${a.label}: ${USAGE_ABSENT.notReported}`} className={cn('flex items-center gap-1 text-muted-foreground', compact ? 'min-w-0 truncate' : 'shrink-0')}>
          {compact ? <span className="min-w-0 truncate"><span className="text-foreground">{a.label}</span> {USAGE_ABSENT.notReported}</span> : <><span className="max-w-24 truncate text-foreground">{a.label}</span><span>{USAGE_ABSENT.notReported}</span></>}
        </span>
      );
    }
    if (!failed && a.planWindows) {
      return (
        <span data-bar-account={a.id} data-testid="usage-bar-waiting" title={`${a.label}: ${C.notChecked}`} className={cn('flex items-center gap-1 text-muted-foreground', compact ? 'min-w-0 truncate' : 'shrink-0')}>
          {compact ? <span className="min-w-0 truncate"><span className="text-foreground">{a.label}</span> {C.notChecked}</span> : <><span className="max-w-24 truncate text-foreground">{a.label}</span><span>{C.notChecked}</span></>}
        </span>
      );
    }
    if (!failed) return null;
    return (
      <span data-bar-account={a.id} data-testid="usage-bar-unavailable" title={`${a.label}: ${C.unavailableShort}`} className={cn('flex items-center gap-1 text-muted-foreground', compact ? 'min-w-0 truncate' : 'shrink-0')}>
          {compact ? <span className="min-w-0 truncate"><span className="text-foreground">{a.label}</span> {C.unavailableShort}</span> : <><span className="max-w-24 truncate text-foreground">{a.label}</span><span>{C.unavailableShort}</span></>}
        </span>
    );
  }
  const reset = resetText(w.resetsAt, now);
  return (
    <span data-bar-account={a.id} className="flex min-w-0 shrink-0 items-center gap-1.5">
      <span className="max-w-24 truncate text-foreground" title={a.label}>{a.label}</span>
      <span className="text-muted-foreground">{w.short}</span>
      <Bar w={w} className="w-9 flex-none" />
      <span className="tabular-nums">{w.reached ? 'limit' : w.percent !== undefined ? `${w.percent}%` : S.notReported}</span>
      {/* ticket 1176 (W3): the sidebar footer keeps the name, the bar and the percent; the reset time, the 5-hour note and the stale note are in the panel (and the hover). */}
      {reset && !compact ? <span className="text-muted-foreground" data-testid="usage-bar-reset">{reset}</span> : null}
      {noFiveHour(a) && !compact ? <span data-testid="usage-no-five-hour" className="text-muted-foreground">{USAGE_ABSENT.noFiveHour}</span> : null}
      {usageIsStale(a.asOf, now) && a.asOf !== undefined && !compact ? <span data-testid="usage-as-of" className="text-muted-foreground">{ACCOUNTS.copy.usageStaleAsOf(asOfText(a.asOf, now))}</span> : null}
    </span>
  );
}

/** Calls the host's Re-check and puts the answers in the store (the broadcast would too; this also covers a failed row). */
export function useRecheck() {
  const client = useClient();
  const [busy, setBusy] = useState<string | 'all' | null>(null);
  const run = async (accountId?: string): Promise<void> => {
    setBusy(accountId ?? 'all');
    try {
      const rows = await client.call('usage.recheck', accountId ? { accountId } : {});
      useAccountMeta.setState((s) => ({ usage: { ...s.usage, ...Object.fromEntries(rows.flatMap((r) => (r.usage ? [[r.accountId, r.usage] as const] : []))) } }));
    } catch { /* the host says nothing new; the old figures and their check stay */ } finally { setBusy(null); }
  };
  return { busy, run };
}

/**
 * ticket 747 P3 (lab A1): the thin usage bar along the window's bottom edge, behind Labs "Usage bar". One line: each reported account's weekly
 * limit (or the 5-hour window), its percent and reset, then "Checked N min ago" and Re-check all. Click the line for the panel: every window of every account
 * with the even-pace marker, when each was last checked, Re-check per account, a plain failure reason, and which account has the most room.
 * Replaces the usage strip while on (the strip returns null then).
 */
/** `place='sidebar'` (ticket 1176, W3): the one compact item for the sidebar's footer row; the main-area strip is gone. */
export function UsageBar({ place = 'main' }: { place?: 'main' | 'sidebar' } = {}) {
  const lab = useLab(USAGE_BAR.labId);
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const open = useUsagePanel((s) => s.open);
  // No figure on the bar and the panel shut: do not keep a clock for a footer that is not there.
  const now = useNow(lab.state !== 'off' && (open || Object.keys(usage).length > 0) ? USAGE_STRIP.tickMs : 0);
  const anchor = useRef<HTMLButtonElement>(null);
  const { busy, run } = useRecheck();
  const actions = useActions();
  const openAccounts = (): void => actions.openSettings('profiles');
  const openUsage = (): void => { setUsagePanelOpen(false); actions.openActivity(); };
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  if (lab.state === 'off') return null;
  // ticket 925 + ticket 941: an account with plan windows is on the bar once it has a figure or a failed check. A CLI with no plan limit is on it
  // ("No plan limit from this CLI") only once the app has read it at least once (it is installed and in use, so its tokens are on the Usage page);
  // one never read, or not installed, stays off the bar (the panel still lists it).
  const onBar = (a: StripAccount): boolean => (a.planWindows ? a.reported || a.check?.ok === false : a.check !== undefined || a.asOf !== undefined);
  const shown = accounts.filter(onBar).slice(0, place === 'sidebar' ? 1 : USAGE_BAR.maxItems);
  // Nothing read yet is not a status. The bar appears when a number or a failed check exists.
  if (shown.length === 0) return null;
  const more = accounts.filter(onBar).length - shown.length;
  const best = bestNow(accounts, now);
  const checked = checkedText(newestCheck(accounts), now);
  if (shown.length === 0) return null;
  const anyPercent = shown.some((a) => headlineWindow(a)?.percent !== undefined);
  const checksFailed = shown.length > 0 && shown.every((a) => a.check?.ok === false && headlineWindow(a)?.percent === undefined);

  const summary = shown.map((a) => {
    if (absentCommand(a) !== undefined && !headlineWindow(a)) return `${a.label} ${USAGE_ABSENT.notReported}`;
    const w = headlineWindow(a);
    return `${a.label} ${w?.short ?? ''} ${w?.percent !== undefined ? `${w.percent}%` : S.notReported}`;
  }).join(', ');
  return (
    <div data-testid="thin-usage-bar" role="group" aria-label={C.barAria} className={cn('app-no-drag flex items-center gap-2 text-xs text-muted-foreground', place === 'sidebar' ? 'min-w-0 flex-1' : 'h-control-sm shrink-0 border-t border-border bg-sidebar px-3')}>
      <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${C.open}. ${summary}`} title={C.open} onClick={() => setUsagePanelOpen(!open)}
        className="flex h-control-xs min-w-0 flex-1 items-center gap-2 overflow-hidden whitespace-nowrap rounded-md px-1 text-left state-fill hover:text-foreground focus-ring">
        {anyPercent && place !== 'sidebar' ? <span className="shrink-0">{C.used}</span> : null}
        {shown.map((a) => <Item key={a.id} a={a} now={now} compact={place === 'sidebar'} />)}
        {more > 0 ? <span className="shrink-0">{C.more(more)}</span> : null}
      </button>
      {/* ticket 925: with nothing on the bar, "Usage not read yet" already says it; a second "Not checked yet" on the right repeated it. */}
      {/* ticket 1183: the sidebar footer has no room for an underlined link beside the name (it clipped the name to one letter); "Accounts" is in the panel's failure row. */}
      {checksFailed && place !== 'sidebar' ? <button type="button" className="shrink-0 rounded-sm underline focus-ring" onClick={openAccounts}>{C.openAccounts}</button> : place === 'sidebar' ? null : <span data-testid="usage-bar-checked" className="shrink-0">{checked}</span>}
      <Popover anchor={anchor} open={open} onClose={() => setUsagePanelOpen(false)} label={C.panelTitle} side="top" align="start">
        <div data-testid="usage-bar-panel" className="flex flex-col gap-2 p-2 text-foreground">
          <p className="flex items-center justify-between gap-2 text-sm font-medium">
            <span>{C.panelTitle}</span>
            <button type="button" aria-label={C.recheckAll} disabled={busy !== null} onClick={() => void run()} className="inline-flex h-control-xs items-center gap-1 rounded-md px-2 text-xs font-normal state-fill disabled:text-muted-foreground disabled:opacity-100">
              {busy === 'all' ? <Loader className="size-icon-sm" /> : <RefreshCw aria-hidden className="size-icon-sm" />}{busy === 'all' ? C.rechecking : C.recheckAll}
            </button>
          </p>
          {best ? <p data-testid="usage-bar-best" className="text-xs text-muted-foreground">{best}</p> : null}
          {accounts.map((a) => <Account key={a.id} a={a} now={now} busy={busy === a.id} disabled={busy !== null} onOpenAccounts={openAccounts} onOpenUsage={openUsage} {...(accounts.length >= 2 ? { onRecheck: () => void run(a.id) } : {})} />)}
          <button type="button" data-testid="usage-bar-open-activity" onClick={openUsage} className="mt-1 flex h-control-sm w-full items-center justify-between gap-2 rounded-md border-t border-border px-2 pt-1 text-left text-sm text-foreground state-fill focus-ring">
            <span>{C.openActivity}</span><ArrowUpRight aria-hidden className="size-icon-sm text-muted-foreground" />
          </button>
        </div>
      </Popover>
    </div>
  );
}

function Account({ a, now, busy, disabled, onRecheck, onOpenAccounts, onOpenUsage }: { a: StripAccount; now: number; busy: boolean; disabled: boolean; onRecheck?: () => void; onOpenAccounts: () => void; onOpenUsage: () => void }) {
  const absent = absentCommand(a);
  const failed = absent === undefined && a.check?.ok === false ? a.check.failure : undefined;
  const at = checkedAt(a);
  const readable = a.planWindows && (a.reported || a.check !== undefined);
  return (
    <section data-bar-detail={a.id} className="flex flex-col gap-1.5 border-t border-border pt-2 first-of-type:border-t-0">
      <p className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-medium">{a.label}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          {a.cli}
          {readable && onRecheck ? (
            <button type="button" aria-label={C.recheckOne(a.label)} title={C.recheckOne(a.label)} disabled={disabled} onClick={onRecheck}
              className="inline-flex size-control-xs items-center justify-center rounded-md state-fill hover:text-foreground disabled:text-muted-foreground disabled:opacity-100">
              {busy ? <Loader className="size-icon-sm" /> : <RefreshCw aria-hidden className="size-icon-sm" />}
            </button>
          ) : null}
        </span>
      </p>
      {failed ? <p data-testid="usage-bar-failure" className="text-xs text-muted-foreground">{C.unavailable(a.label)} <button type="button" className="underline" onClick={onOpenAccounts}>{C.openAccounts}</button></p> : null}
      {absent !== undefined ? (
        <p className="text-xs text-muted-foreground" data-testid="usage-bar-not-reported">
          {USAGE_ABSENT.notReported}
          <button type="button" data-testid="usage-bar-command" className="mt-0.5 block underline" onClick={onOpenUsage}>{USAGE_ABSENT.open}</button>
        </p>
      ) : !a.reported ? (!failed ? <p className="text-xs text-muted-foreground" data-testid="usage-bar-not-reported">{a.planWindows ? S.notReported : S.notReportedBy(a.cli)}</p> : null) : (
        <ul className="flex flex-col gap-2">
          {noFiveHour(a) ? <li data-testid="usage-no-five-hour" className="text-xs text-muted-foreground">{USAGE_ABSENT.noFiveHour}</li> : null}
          {a.windows.map((w) => (
            <li key={w.id} data-usage-window={w.id} className="flex flex-col gap-1">
              <span className="flex items-baseline justify-between gap-2 text-xs"><span className="truncate text-foreground" title={w.tooltip}>{w.label}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{w.reached ? 'Limit reached' : w.percent !== undefined ? S.used(w.percent) : S.notReported}</span></span>
              <Bar w={w} />
              {w.applies ? <span className="text-xs text-muted-foreground">{w.applies}</span> : null}
              <span className="text-xs text-muted-foreground">
                {w.resetsAt !== undefined ? `${S.resets} ${whenText(w.resetsAt, now)}` : `${S.resets}: ${S.notReported.toLowerCase()}`}{` · ${paceText(w)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {a.planWindows && !failed ? (
        <p data-testid="usage-bar-checked-row" className="text-xs text-muted-foreground">
          {checkedText(at, now)}
          {a.check ? ` · ${a.check.basis === 'estimated' ? C.estimated : C.measured}` : ''}
          {a.asOf !== undefined && a.asOf !== at ? ` · ${C.reported(asOfText(a.asOf, now))}` : ''}
        </p>
      ) : null}
    </section>
  );
}
