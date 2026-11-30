import { limitPercentText, limitUsed } from '@idx/protocol/limit-view';
import { DEFAULT_PROFILE_ID } from '#config';
import { usePrefs } from '../theme/prefs';
import { USAGE_ABSENT, USAGE_BAR, USAGE_STRIP, type AgentChoice } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { planOf, useAccountMeta } from '../accounts/meta';
import type { Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { profileForProject } from '../store/profiles';
import { selectActiveSessionId } from '../store/selectors';
import { IconButton, LimitMeter, limitTextTone, Row, TextLink, Tooltip, Truncate } from '../ui';
import { WindowMeter } from './PaceMeter';
import { windowBar } from '../activity/limitsModel';
import { CliMark } from '../ui/CliMark';
import { Loader } from '../ui/Loader';
import { Popover } from '../chat/ChatStatus';
import { checkedHuman, newestCheck, resetParts, tightestWindow } from './barModel';
import { useRecheck } from './UsageBar';
import { setUsagePanelOpen, useUsagePanel } from './usagePanel';
import { stripAccounts, type StripAccount, type StripWindow } from './stripModel';

const C = USAGE_BAR.copy;

/** "this week" / "the 5-hour window" / a credit's own name. */
function windowPhrase(w: StripWindow): string {
  if (w.role === 'weekly') return C.windowWeek;
  if (w.role === 'session') return C.windowSession;
  return w.label.charAt(0).toLowerCase() + w.label.slice(1);
}

const agentOf = (p: Profile | undefined): AgentChoice | null => (p ? (brandIconForAccountKind(p.kind ?? p.provider) as AgentChoice | null) : null);

/** The short figure on the footer: "42%", "Limit", or why there is none. */
/** Empty when nothing has been read yet: the footer then names the account only (ticket 1183 R2A2: no "not read" words on the footer). */
export function previewFigure(a: StripAccount | undefined): string {
  if (!a) return '';
  const w = tightestWindow(a);
  if (w?.reached) return C.limitShort;
  if (w?.percent !== undefined) return limitPercentText(limitUsed(w.percent));
  return a.planWindows ? '' : C.noPlanLimit;
}

/**
 * ticket 1247: the account the sidebar footer speaks for. The open chat's own account; with no chat open, the account a new chat here would start on;
 * then the first account with a figure. Never a guess at a number: an account with nothing read says so.
 */
export function useFocusAccountId(): string | null {
  // ticket 1264 (sweep S1): only a chat ON SCREEN decides. On a page (All chats, Inbox, Projects, Activity) the footer speaks for the default
  // account, never the account of the chat that happened to be opened last.
  const onChat = useIdx((s) => s.view === 'chat');
  const activeId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const chatProfile = useIdx((s) => (activeId ? s.sessions[activeId]?.profileId ?? null : null));
  const projectId = useIdx((s) => s.activeProjectId);
  const profiles = useIdx((s) => s.profiles);
  const fallback = usePrefs((p) => p.defaultProfileId);
  if (chatProfile && profiles.some((p) => p.id === chatProfile)) return chatProfile;
  if (onChat) return profileForProject(profiles, projectId);
  return [fallback, DEFAULT_PROFILE_ID].find((id) => id && profiles.some((p) => p.id === id)) ?? profiles[0]?.id ?? null;
}

/**
 * ticket 1247 (owner issues 9 and 17): the sidebar footer previews the OPEN chat's usage, not a weekly pool: the CLI mark, the account, the percent of its
 * tightest plan window and a thin bar. Click opens the panel: that account first with the percent as the first read, its reset as "in 3 h 20 m · Fri 09:00",
 * its other windows, then every other account.
 */
export function SidebarUsage() {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const open = useUsagePanel((s) => s.open);
  const now = useNow(open || Object.keys(usage).length > 0 ? USAGE_STRIP.tickMs : 0);
  const focusId = useFocusAccountId();
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  const anchor = useRef<HTMLButtonElement>(null);
  const actions = useActions();
  const { busy, run } = useRecheck();
  const profile = profiles.find((p) => p.id === focusId);
  if (!profile) return null;
  const focus = accounts.find((a) => a.id === focusId);
  const w = focus ? tightestWindow(focus) : undefined;
  const figure = previewFigure(focus);
  const hasFigure = w !== undefined;
  const agent = agentOf(profile);
  const plan = planOf(details[profile.id]);
  const who = profile.label;
  return (
    <div data-testid="sidebar-usage" data-account={profile.id} className="app-no-drag min-w-0 flex-1">
      <button ref={anchor} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={C.previewAria(who, hasFigure ? `${figure} ${w ? windowPhrase(w) : ''}`.trim() : figure || C.notChecked)}
        onClick={() => setUsagePanelOpen(!open)}
        className="flex w-full min-w-0 flex-col gap-1 rounded-md px-2 py-1 text-left state-fill focus-ring">
        <span className="flex w-full min-w-0 items-center gap-2">
          {agent ? <CliMark agent={agent} always surface="sidebar" bare /> : null}
          <Truncate data-testid="usage-who" text={who} full={plan ? `${who} · ${plan}` : who} className="flex-1 type-meta text-sidebar-foreground" />
          {figure ? <span data-testid="usage-figure" className={cn('shrink-0 type-meta tabular-nums', hasFigure ? 'font-medium text-sidebar-foreground' : 'text-sidebar-muted-foreground')}>{figure}</span> : null}
        </span>
        {hasFigure && w ? <WindowMeter w={w} label={`${w.label} usage`} testId="usage-preview-meter" /> : null}
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setUsagePanelOpen(false)} label={C.panelTitle} side="top" align="start">
        <UsageDetail accounts={accounts} profiles={profiles} focusId={profile.id} plan={plan} now={now} busy={busy !== null} onRefresh={() => void run()}
          onOpenActivity={() => { setUsagePanelOpen(false); actions.openActivity(); }} onOpenAccounts={() => { setUsagePanelOpen(false); actions.openSettings('profiles'); }} />
      </Popover>
    </div>
  );
}

function ResetLine({ w, now, className }: { w: StripWindow; now: number; className?: string }) {
  const r = resetParts(w.resetsAt, now);
  if (!r) return null;
  return <span data-testid="usage-reset" className={cn('type-meta text-muted-foreground', className)}>{C.resetsBoth(r.relative, r.absolute)}</span>;
}

/** The panel: the focus account first and large, then each other account on one line. */
export function UsageDetail({ accounts, profiles, focusId, plan, now, busy, onRefresh, onOpenActivity, onOpenAccounts }: {
  accounts: readonly StripAccount[]; profiles: readonly Profile[]; focusId: string; plan?: string | undefined; now: number; busy: boolean;
  onRefresh: () => void; onOpenActivity: () => void; onOpenAccounts: () => void;
}) {
  const focus = accounts.find((a) => a.id === focusId);
  const focusProfile = profiles.find((p) => p.id === focusId);
  const lead = focus ? tightestWindow(focus) : undefined;
  const others = focus && lead ? focus.windows.filter((w) => w.id !== lead.id && (w.percent !== undefined || w.reached)) : [];
  const rest = accounts.filter((a) => a.id !== focusId && (tightestWindow(a) !== undefined || a.check?.ok === false));
  const agent = agentOf(focusProfile);
  const failed = focus?.check?.ok === false ? focus.check.failure : undefined;
  return (
    <div data-testid="usage-detail" className="flex flex-col gap-3 pt-1 text-foreground">
      <div className="flex items-center justify-between gap-2 pl-2">
        <span className="flex min-w-0 items-center gap-2">
          {agent ? <CliMark agent={agent} always surface="panel" bare /> : null}
          <span className="truncate type-ui font-medium">{focusProfile?.label ?? C.panelTitle}</span>
          {plan ? <span className="shrink-0 type-meta text-muted-foreground">{plan}</span> : null}
        </span>
        <IconButton label="Refresh" tooltip size="xs" variant="quiet" disabled={busy} onClick={onRefresh}>
          {busy ? <Loader className="size-icon-sm" /> : <RefreshCw aria-hidden className="size-icon-sm" />}
        </IconButton>
      </div>
      {lead ? (
        <section data-testid="usage-hero" data-usage-window={lead.id} className="flex flex-col gap-2 px-2">
          <p className="flex items-baseline gap-2">
            <span data-testid="usage-hero-figure" data-state={windowBar(lead).state} className={cn('type-stat tabular-nums', limitTextTone(windowBar(lead).state))}>{lead.reached ? C.limitShort : limitPercentText(limitUsed(lead.percent))}</span>
            <span className="type-meta text-muted-foreground">{lead.reached ? C.limitOf(windowPhrase(lead)) : C.forWindow(windowPhrase(lead))}</span>
          </p>
          <LimitMeter bar={windowBar(lead)} label={`${lead.label} usage`} testId="usage-hero-meter" size="md" />
          <ResetLine w={lead} now={now} />
          {others.length > 0 ? (
            <ul className="mt-1 flex flex-col gap-1.5">
              {others.map((w) => {
                const r = resetParts(w.resetsAt, now);
                return (
                  <Tooltip key={w.id} bare label={r ? C.resetsBoth(r.relative, r.absolute) : w.label}>
                  <li data-usage-window={w.id} aria-description={r ? C.resetsBoth(r.relative, r.absolute) : undefined} className="grid grid-cols-[minmax(0,1fr)_4rem_4.5rem] items-center gap-2 type-meta">
                    <span className="truncate text-muted-foreground">{w.label}</span>
                    <WindowMeter w={w} label={`${w.label} usage`} />
                    <span data-state={windowBar(w).state} className={cn('text-right tabular-nums', limitTextTone(windowBar(w).state))}>{w.reached ? C.limitShort : limitPercentText(limitUsed(w.percent))}</span>
                  </li>
                  </Tooltip>
                );
              })}
            </ul>
          ) : null}
        </section>
      ) : (
        <p data-testid="usage-hero-none" className="px-2 type-meta text-muted-foreground">
          {failed ? failed.message : focus && !focus.planWindows ? USAGE_ABSENT.notReported : C.notChecked}
          {failed ? <> · <TextLink onClick={onOpenAccounts}>{C.openAccounts}</TextLink></> : null}
        </p>
      )}
      {rest.length > 0 ? (
        <section className="mx-2 flex flex-col gap-1 border-t border-border pt-2">
          <p className="group-label text-muted-foreground">{C.otherAccounts}</p>
          {rest.map((a) => {
            const w = tightestWindow(a);
            const p = profiles.find((x) => x.id === a.id);
            const mark = agentOf(p);
            const r = w ? resetParts(w.resetsAt, now) : undefined;
            return (
              <Tooltip key={a.id} bare label={r ? C.resetsBoth(r.relative, r.absolute) : ''}>
              <div data-bar-detail={a.id} aria-description={r ? C.resetsBoth(r.relative, r.absolute) : undefined} className="grid h-control-sm grid-cols-[1rem_minmax(0,1fr)_4rem_4.5rem] items-center gap-2 type-meta">
                {mark ? <CliMark agent={mark} always surface="panel" bare /> : <span aria-hidden />}
                <span className="truncate">{a.label}</span>
                {w ? <WindowMeter w={w} label={`${a.label} ${w.label} usage`} /> : <span className="truncate text-muted-foreground">{C.unavailableShort}</span>}
                <span data-state={w ? windowBar(w).state : undefined} className={cn('text-right tabular-nums', w ? limitTextTone(windowBar(w).state) : undefined)}>{w ? (w.reached ? C.limitShort : limitPercentText(limitUsed(w.percent))) : ''}</span>
              </div>
              </Tooltip>
            );
          })}
        </section>
      ) : null}
      <div className="mx-1 flex flex-col border-t border-border pt-1">
        <p data-testid="usage-checked" className="px-2 py-1 type-meta text-muted-foreground">{checkedHuman(newestCheck(accounts), now)}</p>
        <Row variant="nav" size="sm" title={C.openActivity} meta={<ArrowUpRight aria-hidden className="size-icon-sm" />} onClick={onOpenActivity} controlProps={{ 'data-testid': 'usage-open-activity' }} />
      </div>
    </div>
  );
}
