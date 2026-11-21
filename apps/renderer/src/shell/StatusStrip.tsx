import { ACCOUNTS, STATUS_STRIP, USAGE_STRIP } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { CircleAlert } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { resetText, useAccountMeta } from '../accounts/meta';
import { Popover } from '../chat/ChatStatus';
import { cn } from '../lib/cn';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useNow } from '../lib/useNow';
import { useNeedsYouCount } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { selectActiveSessionId } from '../store/selectors';
import { Button, Tooltip } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { headlineWindow } from '../usage/barModel';
import { stripAccounts, type StripAccount } from '../usage/stripModel';
import { Bar, UsageDetails } from '../usage/UsageStrip';
import { StatusUpdateSlot } from './StatusUpdateSlot';

const C = STATUS_STRIP;
const WARN = ACCOUNTS.usage.warnAtPercent;
const FULL = USAGE_STRIP.fullPercent;

/** One account: its agent mark, a small bar and what is left; the reset time on hover. Near the limit the figure is amber, at the limit red. */
function Meter({ a, now, focused, onOpen }: { a: StripAccount; now: number; focused: boolean; onOpen(el: HTMLButtonElement): void }) {
  const profiles = useIdx((s) => s.profiles);
  const w = headlineWindow(a);
  if (!w || w.percent === undefined) return null;
  const p = profiles.find((x) => x.id === a.id);
  const icon = brandIconForAccountKind(p?.kind ?? p?.provider);
  const reset = resetText(w.resetsAt, now) ?? '';
  const hit = w.reached || w.percent >= FULL;
  const state = hit ? C.reached : C.left(Math.max(0, FULL - w.percent));
  const near = !hit && w.percent >= WARN;
  return (
    <Tooltip label={C.meterAria(a.label, state, reset)}>
      <Button size="sm" variant="quiet" data-status-meter={a.id} data-focused={focused || undefined} data-state={hit ? 'reached' : near ? 'near' : 'ok'}
        aria-label={C.meterAria(a.label, state, reset)} onClick={(e) => onOpen(e.currentTarget)}
        className={cn('gap-1.5 font-normal tabular-nums', focused ? 'text-foreground' : 'text-muted-foreground')}>
        {icon ? <BrandIcon id={icon} size="icon-sm" /> : null}
        <span className={cn('max-w-28 truncate', !focused && 'hidden @5xl:inline')}>{a.label}</span>
        <Bar w={w} className="w-10" />
        {hit ? <CircleAlert aria-hidden className="size-icon-sm shrink-0 text-danger" /> : null}
        <span className={cn('font-mono', hit ? 'text-danger-text' : near ? 'text-attn-text' : undefined)}>{state}</span>
      </Button>
    </Tooltip>
  );
}

/**
 * The window's status strip along the bottom of the main area (desk level, no box): what waits on you and what is working at the left (a click opens
 * the Inbox), one meter per account with plan limits at the right (the focused chat's account first and emphasised); a meter opens every account's
 * windows. Narrow: the focused account and "+N". Settings ▸ General ▸ Usage strip "Off" hides the meters, never the counts.
 */
export function StatusStrip() {
  const actions = useActions();
  const root = useRef<HTMLDivElement>(null);
  const compact = useNarrowerThan(root, C.compactBelowPx);
  const off = usePrefs((p) => p.usageStrip) === 'off';
  const needs = useNeedsYouCount();
  const working = useIdx((s) => Object.values(s.sessions).filter((x) => x.status === 'working' && !x.archived && !s.pendingArchive[x.id]).length);
  const focusedAccount = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.profileId : undefined) ?? s.draft.profileId ?? null; });
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_STRIP.tickMs);
  const all = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  // Pay-per-use accounts have no plan limit: they are not shown here.
  const limited = useMemo(() => all.filter((a) => a.planWindows && a.reported && headlineWindow(a)?.percent !== undefined)
    .sort((x, y) => Number(y.id === focusedAccount) - Number(x.id === focusedAccount)), [all, focusedAccount]);
  const shown = compact ? limited.slice(0, 1) : limited;
  const more = limited.length - shown.length;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement | null>(null);
  const openAt = (el: HTMLButtonElement): void => { anchor.current = el; setOpen(true); };
  const counts = [needs > 0 ? C.needs(needs) : '', working > 0 ? C.working(working) : ''].filter(Boolean).join(' · ') || C.calm;
  return (
    <div ref={root} role="status" aria-label={C.label} data-testid="status-strip" data-compact={compact || undefined}
      className="@container flex h-7 shrink-0 items-center gap-2 bg-background px-3 type-caption text-muted-foreground">
      <Button size="sm" variant="quiet" data-status-counts onClick={() => actions.openHome()}
        className={cn('font-normal tabular-nums', needs > 0 ? 'text-foreground' : 'text-muted-foreground')}>
        {needs > 0 ? <span aria-hidden className="size-1.5 rounded-full bg-attn" /> : null}{counts}
      </Button>
      <StatusUpdateSlot />
      {off || shown.length === 0 ? null : (
        <div role="group" aria-label={C.limits} data-status-meters className="ml-auto flex min-w-0 items-center gap-1">
          {shown.map((a) => <Meter key={a.id} a={a} now={now} focused={a.id === focusedAccount} onOpen={openAt} />)}
          {more > 0 ? <Button size="sm" variant="quiet" data-status-more onClick={(e) => openAt(e.currentTarget)} className="font-normal tabular-nums">{C.more(more)}</Button> : null}
        </div>
      )}
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={C.limits}>
        <UsageDetails accounts={all} now={now} />
      </Popover>
    </div>
  );
}
