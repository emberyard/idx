import { ACCOUNTS, USAGE_ABSENT, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { creditOutlook } from '@idx/protocol/observability';
import { CircleAlert, Ellipsis, RefreshCw, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { startAccountMetaFeed, useAccountMeta } from '../accounts/meta';
import type { UsageDailyRow } from '@idx/protocol/observability';
import { cn } from '../lib/cn';
import { formatUsd } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, DropdownMenu, IconButton, Skeleton, type MenuEntry } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { checkedText, newestCheck } from '../usage/barModel';
import { stripAccounts, type StripAccount, type StripWindow } from '../usage/stripModel';
import { spendOf } from '../usage/usagePageModel';
import { useRecheck } from '../usage/UsageBar';
import { useEffect } from 'react';
import { clockText, leftText, limitCards, pausedChats, windowState, type LimitCard, type LimitState } from './limitsModel';
import { NotReported, Region } from './parts';

const L = USAGE_ACTIVITY.page.copy.limits;
const P = USAGE_ACTIVITY.page;

const BAR_TONE: Record<LimitState, string> = { ok: 'bg-foreground/70', near: 'bg-attn', reached: 'bg-danger' };
const clamp = (n: number): number => Math.min(ACCOUNTS.usage.percent, Math.max(0, n));

/** A window's meter: 6 px, full card width. Ink below the warn line, `attn` from it, `danger` once reached. The tick is where an even pace would stand. */
function Meter({ w, state }: { w: StripWindow; state: LimitState }) {
  return (
    <span role="meter" aria-label={`${w.label} usage`} aria-valuemin={0} aria-valuemax={ACCOUNTS.usage.percent} aria-valuenow={w.percent === undefined ? undefined : clamp(w.percent)}
      aria-valuetext={w.percent === undefined ? L.notReported : `${w.percent}%`} data-testid="activity-limit-meter" data-state={state}
      className="relative block h-1.5 w-full overflow-hidden rounded-full bg-muted">
      {w.percent !== undefined ? <span className={cn('absolute inset-y-0 left-0 rounded-full', BAR_TONE[state])} style={{ width: `${clamp(w.percent)}%` }} /> : null}
      {w.evenPace !== undefined ? <span aria-hidden data-testid="activity-limit-pace" className="absolute inset-y-0 w-px bg-foreground/70" style={{ left: `${clamp(w.evenPace)}%` }} /> : null}
    </span>
  );
}

function WindowBlock({ w, now }: { w: StripWindow; now: number }) {
  const state = windowState(w);
  const left = w.resetsAt === undefined ? undefined : leftText(w.resetsAt - now);
  const reset = w.resetsAt === undefined ? L.resetsUnknown : L.resets(clockText(w.resetsAt, now), left ?? '');
  return (
    <li data-usage-window={w.id} data-state={state} className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-3">
        <span className="type-ui" title={w.tooltip}>{w.label}</span>
        {w.percent === undefined && !w.reached ? <NotReported /> : <span className="type-ui font-medium tabular-nums" data-testid="activity-limit-percent">{w.percent === undefined ? '' : `${w.percent}%`}</span>}
      </span>
      <Meter w={w} state={state} />
      {w.applies ? <span className="type-meta text-muted-foreground">{w.applies}</span> : null}
      {state === 'reached' ? (
        <span className="type-meta text-danger-text" data-testid="activity-limit-reached">
          <CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />
          {w.resetsAt === undefined ? L.reachedNoReset : L.reachedLine(left ?? '')}
          <span className="text-muted-foreground"> · {w.resetsAt === undefined ? L.resetsUnknown : clockText(w.resetsAt, now)}</span>
        </span>
      ) : (
        <span className="type-meta text-muted-foreground tabular-nums" data-testid="activity-limit-resets">
          {state === 'near' ? <span className="mr-1 font-medium text-attn-text"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{L.near} ·</span> : null}
          {reset}{w.pace === 'ahead' && w.paceGap !== undefined ? ` · ${L.ahead(Math.abs(w.paceGap))}` : ''}
        </span>
      )}
    </li>
  );
}

/** Metered account: what the CLI reported spending today and this month, and the balance the person typed (the one estimate, tagged). */
function Metered({ a, daily, now }: { a: StripAccount; daily: readonly UsageDailyRow[]; now: number }) {
  const credit = usePrefs((s) => s.usageCredit[a.id]);
  const spend = spendOf(daily, a.id, now, credit?.since);
  const money = (v: number | null): React.ReactNode => (v === null ? <NotReported /> : <span className="tabular-nums">{formatUsd(v)}</span>);
  const left = credit ? creditOutlook({ start: credit.amount, spent: spend.sinceCredit ?? 0, spentLastDays: 0, days: USAGE_PAGE.creditAverageDays, now }).left : null;
  return (
    <dl className="grid grid-cols-2 gap-3" data-testid="activity-metered" data-setting-key="usageCredit">
      <div><dt className="type-meta text-muted-foreground">{L.spentToday}</dt><dd className="type-ui font-medium">{money(spend.today)}</dd></div>
      <div><dt className="type-meta text-muted-foreground">{L.spentMonth}</dt><dd className="type-ui font-medium">{money(spend.month)}</dd></div>
      {credit ? (
        <div className="col-span-2" data-testid="activity-balance">
          <dt className="type-meta text-muted-foreground">{L.balance} {formatUsd(credit.amount)}</dt>
          <dd className="type-ui">
            {spend.sinceCredit === null ? <NotReported /> : <span className="tabular-nums text-muted-foreground">{L.spentSince(formatUsd(spend.sinceCredit))}</span>}
            {left !== null ? <span className="ml-2 font-medium tabular-nums">{L.balanceLeft} {formatUsd(left)} <span className="rounded-sm border border-border px-1 type-caption font-normal text-muted-foreground">{L.estimated}</span></span> : null}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function BalanceEditor({ id, onDone }: { id: string; onDone: () => void }) {
  const update = usePrefs((s) => s.update);
  const [text, setText] = useState('');
  const amount = Number(text.replace(/[^0-9.]/g, ''));
  const ok = text.trim() !== '' && Number.isFinite(amount) && amount > 0;
  const set = (): void => {
    if (!ok) return;
    update({ usageCredit: { ...usePrefs.getState().usageCredit, [id]: { amount, since: Date.now() } } });
    onDone();
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid="activity-balance-editor">
      <p className="type-meta text-muted-foreground">{L.balanceHelp}</p>
      <div className="flex items-center gap-2">
        <input aria-label={L.balanceInput} inputMode="decimal" placeholder={L.balanceInput} value={text} autoFocus onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') set(); if (e.key === 'Escape') onDone(); }}
          className="h-control-sm w-44 rounded-md border border-border bg-background px-2 type-ui tabular-nums focus-ring" />
        <Button size="sm" variant="outline" disabled={!ok} onClick={set}>{L.balanceSet}</Button>
      </div>
    </div>
  );
}

function Card({ c, now, onRecheck, busy, daily }: { c: LimitCard; now: number; onRecheck: () => void; busy: boolean; daily: readonly UsageDailyRow[] }) {
  const a = c.account;
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const usage = useAccountMeta((s) => s.usage[a.id]);
  const credit = usePrefs((s) => s.usageCredit[a.id]);
  const update = usePrefs((s) => s.update);
  const [editing, setEditing] = useState(false);
  const icon = brandIconForAccountKind(c.profile?.kind ?? c.profile?.provider);
  const reached = c.state === 'reached';
  const paused = useMemo(() => (reached ? pausedChats(a.id, usage, sessions, messages, now) : []), [reached, a.id, usage, sessions, messages, now]);
  const entries: MenuEntry[] = [
    ...(c.kind !== 'metered' ? [{ kind: 'item', id: 'recheck', label: L.recheck, icon: RefreshCw, disabled: busy, onSelect: onRecheck } as MenuEntry] : []),
    ...(c.kind === 'metered' ? [
      { kind: 'item', id: 'set', label: L.setBalance, onSelect: () => setEditing(true) } as MenuEntry,
      { kind: 'item', id: 'clear', label: L.clearBalance, disabled: !credit, onSelect: () => { const { [a.id]: _drop, ...rest } = usePrefs.getState().usageCredit; update({ usageCredit: rest }); } } as MenuEntry,
    ] : []),
  ];
  const names = paused.slice(0, P.pausedNames).map((s) => s.title).join(', ');
  return (
    <article data-testid="activity-limit-card" data-account={a.id} data-state={c.state} data-kind={c.kind}
      className={cn('group relative flex min-w-0 flex-col gap-3 overflow-hidden rounded-lg border bg-card p-4', reached ? 'border-danger/60' : 'border-border')}>
      {reached ? <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-danger" /> : null}
      <header className="flex min-w-0 items-center gap-2">
        {icon ? <BrandIcon id={icon} size="icon" /> : null}
        <h3 className="min-w-0 truncate card-title" title={a.label}>{a.label}</h3>
        <span className="shrink-0 type-meta text-muted-foreground" data-testid="activity-limit-cli">{a.cli}</span>
        <span className="flex-1" />
        {entries.length > 0 ? <span className="opacity-0 transition-quick focus-within:opacity-100 group-hover:opacity-100">
          <DropdownMenu label={`${a.label} actions`} entries={entries} align="end" trigger={(p) => <IconButton {...p} label={`${a.label} actions`} size="sm" variant="ghost-muted"><Ellipsis /></IconButton>} />
        </span> : null}
      </header>
      {c.kind === 'plan' ? <ul className="flex flex-col gap-3">{a.windows.map((w) => <WindowBlock key={w.id} w={w} now={now} />)}</ul> : null}
      {c.kind === 'failed' ? <p className="type-meta text-danger-text" data-testid="activity-limit-failed"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{L.failed(c.failure ?? '')}</p> : null}
      {c.kind === 'metered' ? <Metered a={a} daily={daily} now={now} /> : null}
      {editing ? <BalanceEditor id={a.id} onDone={() => setEditing(false)} /> : null}
      {reached ? (
        <p className="type-meta text-muted-foreground" data-testid="activity-limit-paused" data-inferred title={paused.length === 0 ? undefined : L.pausedWhy}>
          {paused.length === 0 ? L.pausedNone : <>{L.paused(names)}{paused.length > P.pausedNames ? ` ${L.pausedMore(paused.length - P.pausedNames)}` : ''}</>}
        </p>
      ) : null}
      {c.kind === 'plan' && a.check?.ok === false ? <p className="type-meta text-danger-text">{L.failed(a.check.failure?.message ?? '')}</p> : null}
    </article>
  );
}

/**
 * ticket 1165 (wave 4): the Limits region. Cards come from `stripAccounts()` (the footer meter's own model), so the two can never disagree. It reads the
 * account store, not a host call: the cards are drawn before any Activity query returns. Reached first, then the highest percent, then metered accounts.
 */
export function LimitsRegion({ nonce }: { nonce: number }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const loaded = useAccountMeta((s) => s.loaded);
  const now = useNow(USAGE_PAGE.tickMs);
  const { busy, run } = useRecheck();
  useEffect(() => startAccountMetaFeed(client), [client]);
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  const { cards, noLimit, unread } = useMemo(() => limitCards(accounts, profiles), [accounts, profiles]);
  const metered = cards.some((c) => c.kind === 'metered');
  const daily = useAsync(() => (metered ? client.call('usage.daily', { days: USAGE_PAGE.dailyDays }).catch(() => [] as UsageDailyRow[]) : Promise.resolve([] as UsageDailyRow[])), [client, metered, nonce]);
  const checked = newestCheck(accounts);
  const canCheck = accounts.some((a) => a.planWindows);
  const names = (list: readonly StripAccount[]): string => [...new Set(list.map((a) => a.cli))].join(', ');
  const clis = [...new Set(noLimit.map((a) => a.cli))];
  return (
    <Region id="activity-limits" card={false} title={L.title} note={cards.length > 0 || checked !== undefined ? checkedText(checked, now) : undefined}
      actions={canCheck ? <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run()}><RefreshCw aria-hidden className="size-icon-sm" />{busy === 'all' ? L.rechecking : L.recheckAll}</Button> : undefined}>
      {!loaded && cards.length === 0 ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${P.limitCardMinRem}rem), 1fr))` }} aria-busy>
          {Array.from({ length: P.limitsSkeletonCards }, (_, i) => <Skeleton key={i} className="h-36 rounded-lg" />)}
        </div>
      ) : cards.length === 0 ? (
        <p className="type-ui text-muted-foreground" data-testid="activity-limits-none">{L.none}</p>
      ) : (
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${P.limitCardMinRem}rem), 1fr))` }} data-testid="activity-limit-grid">
          {cards.map((c) => <Card key={c.account.id} c={c} now={now} busy={busy === c.account.id || busy === 'all'} onRecheck={() => void run(c.account.id)} daily={daily.data ?? []} />)}
        </div>
      )}
      {clis.length > 0 || unread.length > 0 ? (
        <p className="type-meta text-muted-foreground" data-testid="activity-no-limit" title={USAGE_ABSENT.notReported}>
          {clis.length > 0 ? (clis.length === 1 ? L.noLimitOne(clis[0]!) : L.noLimitClis(clis.join(', '))) : ''}
          {unread.length > 0 ? `${clis.length > 0 ? ' ' : ''}${names(unread)}: ${L.neverRead}.` : ''}
        </p>
      ) : null}
    </Region>
  );
}
