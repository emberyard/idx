import { ACCOUNTS, CLI_MARK, USAGE_ABSENT, USAGE_BAR, USAGE_STRIP, usageAbsentCommand, type AgentChoice } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { ArrowUpRight, ChevronRight, RefreshCw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { asOfText, planOf, resetText, usageIsStale, useAccountMeta } from '../accounts/meta';
import { clockText } from '../activity/limitsModel';
import { Popover } from '../chat/ChatStatus';
import { cn } from '../lib/cn';
import { Loader } from '../ui/Loader';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { bestNowName, checkedHuman, headlineWindow, newestCheck, tightestWindow } from './barModel';
import { PaceMeter } from './PaceMeter';
import { setUsagePanelOpen, useUsagePanel } from './usagePanel';
import { CREDIT_ROLES, stripAccounts, type StripAccount, type StripWindow } from './stripModel';
import { IconButton, Meter, Row, TextLink, Tooltip } from '../ui';
import { CliMark } from '../ui/CliMark';
import type { Profile } from '../host/rpc';

const C = USAGE_BAR.copy;
const S = USAGE_STRIP.copy;

/** A window's bar with the even-pace marker. Same meaning as the strip's: where usage would stand if spread evenly over the window. */
const clampPct = (n: number): number => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

function Bar({ w, className }: { w: StripWindow; className?: string }) {
  return (
    <PaceMeter percent={w.percent} evenPace={w.evenPace} label={`${w.label} usage`} valueText={w.percent === undefined ? S.notReported : S.used(w.percent)}
      paceLabel={w.evenPace === undefined ? undefined : S.paceTick(w.evenPace)} testId="usage-bar-meter" paceTestId="usage-bar-even-pace" {...(className ? { className } : {})} />
  );
}

/** A CLI with no plan window. Its stored check is "we cannot read one", which is expected, not a failure. */
const absentCommand = (a: StripAccount): string | undefined => (a.planWindows ? undefined : usageAbsentCommand(a.cli));

/** Claude answered, and the answer had no 5-hour window. */
const noFiveHour = (a: StripAccount): boolean => a.planWindows && a.reported && a.windows.some((w) => w.id === 'seven_day' || w.id === 'five_hour') && !a.windows.some((w) => w.role === 'session');

/** "this week" / "this session": the words after "88% of", so the percent is never of nothing. */
function windowPhrase(w: StripWindow): string {
  if (w.role === 'weekly') return C.windowWeek;
  if (w.role === 'session') return C.windowSession;
  return w.label.charAt(0).toLowerCase() + w.label.slice(1);
}

/** Who the footer names: the account label, or the product only when that label is empty. */
export function sidebarUsageWho(a: StripAccount, profile: Profile | undefined): string {
  const named = a.label.trim();
  if (named) return named;
  const agent = brandIconForAccountKind(profile?.kind ?? profile?.provider) as AgentChoice | null;
  return agent ? CLI_MARK.products[agent] : a.label;
}

/** Sidebar footer: "<account> · 88% of this week". Two accounts of one assistant stay distinct. */
export function sidebarUsageLine(a: StripAccount, w: StripWindow, profile: Profile | undefined): string {
  const who = sidebarUsageWho(a, profile);
  const phrase = windowPhrase(w);
  if (w.reached) return C.sidebarLimit(who, phrase);
  if (w.percent === undefined) return C.sidebarMissing(who, S.notReported);
  return C.sidebarOf(who, w.percent, phrase);
}

/** Hover keeps the plan word ("Pro") that the line itself does not. */
export function sidebarUsageTip(line: string, plan: string | undefined): string {
  const named = plan?.trim();
  return named ? C.sidebarTip(line, named) : line;
}

/** One account on the bar: name, its weekly limit (or the 5-hour window), percent and when it resets. The sidebar row names the account and the window ("Personal · 88% of this week") beside an icon-size ring. A real failed check shows the failure in words. A CLI that cannot report a plan window stays calm. */
function Item({ a, now, compact = false, profile, plan }: { a: StripAccount; now: number; compact?: boolean; profile?: Profile | undefined; plan?: string | undefined }) {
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
  const measure = sidebarUsageLine(a, w, profile);
  const tip = sidebarUsageTip(measure, plan);
  const figure = w.reached ? S.limitWord : w.percent !== undefined ? S.used(w.percent) : S.notReported;
  return (
    <span data-bar-account={a.id} className="flex min-w-0 shrink-0 items-center gap-1.5">
      {compact ? (
        <>
          <span data-testid="usage-measure" className="min-w-0 truncate text-foreground" title={tip}>{measure}</span>
          <Meter variant="ring" value={w.percent === undefined ? null : clampPct(w.percent)} label={tip} valueText={w.percent === undefined ? S.notReported : S.used(w.percent)} />
        </>
      ) : (
        <span className="max-w-24 truncate text-foreground" title={a.label}>{a.label}</span>
      )}
      {compact ? null : (
        <>
          <Bar w={w} className="w-9 flex-none" />
        </>
      )}
      {compact ? null : <span className="shrink-0 tabular-nums">{figure}</span>}
      {/* ticket 1176 (W3): the sidebar footer keeps the name, the plan word, the ring and the percent on one line; the reset time, the 5-hour note and the stale note are in the panel (and the hover). */}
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
  // ticket 1183 (R2A2, UX-05, R2-21): the sidebar footer shows a figure (the account, its limit and percent) only when there is one. "Personal unavailable" / "not checked yet" said nothing a person could act on
  // (and an account that had just answered read as broken), so with no figure the footer shows nothing; the Activity page and Settings carry the failure in words.
  const shown = accounts.filter((a) => onBar(a) && (place !== 'sidebar' || headlineWindow(a)?.percent !== undefined || headlineWindow(a)?.reached === true)).slice(0, place === 'sidebar' ? 1 : USAGE_BAR.maxItems);
  // Nothing read yet is not a status. The bar appears when a number or a failed check exists.
  if (shown.length === 0) return null;
  const more = place === 'sidebar' ? 0 : accounts.filter(onBar).length - shown.length;
  const bestName = bestNowName(accounts);
  const checked = checkedHuman(newestCheck(accounts), now);
  if (shown.length === 0) return null;
  const anyPercent = shown.some((a) => headlineWindow(a)?.percent !== undefined);
  const checksFailed = shown.length > 0 && shown.every((a) => a.check?.ok === false && headlineWindow(a)?.percent === undefined);

  const summary = shown.map((a) => {
    if (absentCommand(a) !== undefined && !headlineWindow(a)) return `${a.label} ${USAGE_ABSENT.notReported}`;
    const w = headlineWindow(a);
    return `${a.label} ${w?.percent !== undefined ? USAGE_STRIP.copy.usedOf(w.percent, w.short ?? S.planWord) : S.notReported}`;
  }).join(', ');
  return (
    <div data-testid="thin-usage-bar" role="group" aria-label={C.barAria} className={cn('app-no-drag flex items-center gap-2 text-xs text-muted-foreground', place === 'sidebar' ? 'min-w-0 flex-1' : 'h-control-sm shrink-0 border-t border-border bg-sidebar px-3')}>
      <Tooltip label={C.open} className="flex min-w-0 flex-1">
      <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${C.open}. ${summary}`} onClick={() => setUsagePanelOpen(!open)}
        className={cn('flex h-control-xs min-w-0 w-full flex-1 items-center gap-2 overflow-hidden whitespace-nowrap rounded-md text-left state-fill hover:text-foreground focus-ring', place === 'sidebar' ? 'px-0' : 'px-1')}>
        {anyPercent && place !== 'sidebar' ? <span className="shrink-0">{C.used}</span> : null}
        {shown.map((a) => {
          const profile = profiles.find((p) => p.id === a.id);
          const plan = planOf(details[a.id]);
          return <Item key={a.id} a={a} now={now} compact={place === 'sidebar'} {...(profile ? { profile } : {})} {...(plan ? { plan } : {})} />;
        })}
        {more > 0 ? <span className="shrink-0">{C.more(more)}</span> : null}
      </button>
      </Tooltip>
      {/* ticket 925: with nothing on the bar, "Usage not read yet" already says it; a second "Not checked yet" on the right repeated it. */}
      {/* ticket 1183: the sidebar footer has no room for an underlined link beside the name (it clipped the name to one letter); "Accounts" is in the panel's failure row. */}
      {checksFailed && place !== 'sidebar' ? <TextLink className="shrink-0" onClick={openAccounts}>{C.openAccounts}</TextLink> : place === 'sidebar' ? null : <span data-testid="usage-bar-checked" className="shrink-0">{checked}</span>}
      <Popover anchor={anchor} open={open} onClose={() => setUsagePanelOpen(false)} label={C.panelTitle} side="top" align="start">
        <UsagePanel accounts={accounts} profiles={profiles} now={now} bestName={bestName} checked={checked} busy={busy !== null} onRefresh={() => void run()} onOpenAccounts={openAccounts} onOpenUsage={openUsage} />
      </Popover>
    </div>
  );
}

const hasFigure = (a: StripAccount): boolean => tightestWindow(a) !== undefined;
const isQuiet = (a: StripAccount): boolean => !hasFigure(a) && !(a.check?.ok === false && a.check.failure);

function UsagePanel({ accounts, profiles, now, bestName, checked, busy, onRefresh, onOpenAccounts, onOpenUsage }: {
  accounts: StripAccount[]; profiles: readonly Profile[]; now: number; bestName: string | undefined; checked: string; busy: boolean;
  onRefresh: () => void; onOpenAccounts: () => void; onOpenUsage: () => void;
}) {
  const shown = accounts.filter((a) => !isQuiet(a));
  const quiet = accounts.filter(isQuiet);
  const [quietOpen, setQuietOpen] = useState(false);
  return (
    <div data-testid="usage-bar-panel" className="grid w-full items-center gap-x-2 gap-y-0.5 p-1 text-xs text-foreground" style={{ gridTemplateColumns: USAGE_ROW_COLUMNS }}>
      <p className="col-span-full flex h-7 items-center justify-between gap-2">
        <span className="type-ui font-medium">{C.panelTitle}</span>
        <IconButton label="Refresh" tooltip size="xs" variant="quiet" disabled={busy} onClick={onRefresh}>
          {busy ? <Loader className="size-icon-sm" /> : <RefreshCw aria-hidden className="size-icon-sm" />}
        </IconButton>
      </p>
      {bestName ? <p data-testid="usage-bar-best" className="col-span-full truncate text-muted-foreground">Best now: {bestName}</p> : null}
      {shown.map((a) => <AccountRow key={a.id} a={a} profile={profiles.find((p) => p.id === a.id)} now={now} onOpenAccounts={onOpenAccounts} onOpenUsage={onOpenUsage} />)}
      {quiet.length > 0 ? (
        <>
          <button type="button" aria-expanded={quietOpen} data-testid="usage-bar-quiet" onClick={() => setQuietOpen((v) => !v)}
            className="col-span-full grid h-7 grid-cols-subgrid items-center text-left text-muted-foreground focus-ring">
            <ChevronRight aria-hidden className={cn('size-icon-sm justify-self-center transition-quick', quietOpen && 'rotate-90')} />
            <span className="col-span-5 truncate">{quiet.length} without limits</span>
          </button>
          {quietOpen ? <p className="col-span-full truncate pl-6 text-muted-foreground">{quiet.map((a) => a.label).join(', ')}</p> : null}
        </>
      ) : null}
      <p data-testid="usage-bar-checked-row" className="col-span-full truncate text-muted-foreground">{checked}</p>
      <Row variant="nav" size="sm" title={C.openActivity} meta={<ArrowUpRight aria-hidden className="size-icon-sm" />} onClick={onOpenUsage} className="col-span-full mt-1 border-t border-border" controlProps={{ 'data-testid': 'usage-bar-open-activity' }} />
    </div>
  );
}

/** Chevron, mark, name, bar, percent, reset. Every row keeps all six so a row with no chevron still lines up. */
const USAGE_ROW_COLUMNS = '1rem 1rem minmax(0,1fr) 3rem 4.5rem max-content';

function statusWords(message: string): string {
  return /not signed in/i.test(message) ? 'Not signed in' : message;
}

function AccountRow({ a, profile, now, onOpenAccounts, onOpenUsage }: { a: StripAccount; profile: Profile | undefined; now: number; onOpenAccounts: () => void; onOpenUsage: () => void }) {
  const [open, setOpen] = useState(false);
  const failed = a.check?.ok === false ? a.check.failure : undefined;
  const lead = tightestWindow(a);
  const others = lead ? a.windows.filter((w) => w.id !== lead.id) : [];
  const agent = brandIconForAccountKind(profile?.kind ?? profile?.provider) as AgentChoice | null;
  const reset = lead?.resetsAt !== undefined ? `resets ${clockText(lead.resetsAt, now).replace(/^Today /, '')}` : '';
  if (!lead && failed) {
    const words = statusWords(failed.message || C.unavailable(a.label));
    return (
      <div data-bar-detail={a.id} data-testid="usage-bar-failure" title={failed.message} className="col-span-full grid h-7 grid-cols-subgrid items-center">
        <span aria-hidden />
        {agent ? <CliMark agent={agent} always surface="panel" bare /> : <span aria-hidden />}
        <span className="truncate text-foreground">{a.label}</span>
        <span className="col-span-2 truncate text-muted-foreground">{words}</span>
        <TextLink className="justify-self-end" onClick={onOpenAccounts}>{C.openAccounts}</TextLink>
      </div>
    );
  }
  if (!lead && absentCommand(a) !== undefined) {
    return (
      <div data-bar-detail={a.id} className="col-span-full grid h-7 grid-cols-subgrid items-center text-muted-foreground" data-testid="usage-bar-not-reported">
        <span aria-hidden />
        {agent ? <CliMark agent={agent} always surface="panel" bare /> : <span aria-hidden />}
        <span className="truncate">{a.label}</span>
        <span className="col-span-2" />
        <TextLink data-testid="usage-bar-command" className="justify-self-end" onClick={onOpenUsage}>{USAGE_ABSENT.open}</TextLink>
      </div>
    );
  }
  if (!lead) return null;
  const pct = lead.reached ? S.limitWord : lead.percent !== undefined ? S.used(lead.percent) : '';
  return (
    <section data-bar-detail={a.id} data-usage-window={lead.id} className="col-span-full grid grid-cols-subgrid">
      <button type="button" aria-expanded={others.length > 0 ? open : undefined} onClick={() => { if (others.length > 0) setOpen((v) => !v); }} onKeyDown={(e) => { if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && others.length > 0) { e.preventDefault(); setOpen(e.key === 'ArrowRight'); } }}
        className="col-span-full grid h-7 grid-cols-subgrid items-center text-left focus-ring">
        {others.length > 0 ? <ChevronRight aria-hidden className={cn('size-icon-sm justify-self-center text-muted-foreground transition-quick', open && 'rotate-90')} /> : <span aria-hidden />}
        {agent ? <CliMark agent={agent} always surface="panel" bare /> : <span aria-hidden />}
        <span className="truncate text-foreground">{a.label}{lead.short ? <span data-usage-window-name className="text-muted-foreground"> · {lead.short}</span> : null}</span>
        <Bar w={lead} className="w-full" />
        <span className="text-right tabular-nums text-foreground">{pct}</span>
        <span className="text-right text-muted-foreground">{reset}</span>
      </button>
      {open ? others.map((w) => <OtherWindow key={w.id} w={w} now={now} />) : null}
    </section>
  );
}

function OtherWindow({ w, now }: { w: StripWindow; now: number }) {
  const pct = w.reached ? S.limitWord : w.percent !== undefined ? S.used(w.percent) : S.notReported;
  const reset = w.resetsAt !== undefined ? `resets ${clockText(w.resetsAt, now).replace(/^Today /, '')}` : '';
  return (
    <li data-usage-window={w.id} title={w.applies ? `${w.label}. ${w.applies}` : w.label} className="col-span-full grid h-7 grid-cols-subgrid items-center">
      <span aria-hidden />
      <span aria-hidden />
      <span className="truncate text-muted-foreground">{w.label}</span>
      <Bar w={w} className="w-full" />
      <span className="text-right tabular-nums">{pct}</span>
      <span className="text-right text-muted-foreground">{reset}</span>
    </li>
  );
}
