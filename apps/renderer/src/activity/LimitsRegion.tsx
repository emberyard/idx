import { ACCOUNTS, USAGE_ABSENT, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { creditOutlook } from '@idx/protocol/observability';
import { ChevronRight, CircleAlert, Ellipsis, Info, RefreshCw, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { startAccountMetaFeed, useAccountMeta } from '../accounts/meta';
import type { UsageDailyRow } from '@idx/protocol/observability';
import { cn } from '../lib/cn';
import { formatUsd, plural } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, Card as KitCard, DropdownMenu, IconButton, Input, Skeleton, TextLink, Tooltip, Truncate, type MenuEntry } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { checkedHuman, minutesAgo, newestCheck, tightestWindow } from '../usage/barModel';
import { stripAccounts, type StripAccount, type StripWindow } from '../usage/stripModel';
import { spendOf } from '../usage/usagePageModel';
import { useRecheck } from '../usage/UsageBar';
import { useEffect } from 'react';
import { clockText, leftText, limitCards, pausedChats, windowState, type LimitCard } from './limitsModel';
import { PaceMeter } from '../usage/PaceMeter';
import { NotReported, Region } from './parts';

const L = USAGE_ACTIVITY.page.copy.limits;
const P = USAGE_ACTIVITY.page;

/** The paused-chat list. The reason is hover text only when the pause was inferred. */
function PausedNote({ why, children }: { why: string | undefined; children: ReactNode }) {
  const body = <div className="type-meta text-muted-foreground" data-testid="activity-limit-paused" data-inferred>{children}</div>;
  return why ? <Tooltip label={why}>{body}</Tooltip> : body;
}

/** A window's meter: the kit `Meter` with the tick where an even pace would stand. Ink below the warn line, `attn` from it, `danger` once reached. */
function WindowMeter({ w }: { w: StripWindow }) {
  return (
    <PaceMeter percent={w.percent === undefined ? undefined : Math.min(ACCOUNTS.usage.percent, Math.max(0, w.percent))} evenPace={w.evenPace} className="w-full"
      label={`${w.label} usage`} valueText={w.percent === undefined ? L.notReported : `${w.percent}%`} testId="activity-limit-meter" paceTestId="activity-limit-pace" />
  );
}

function WindowBlock({ w, now }: { w: StripWindow; now: number }) {
  const state = windowState(w);
  const left = w.resetsAt === undefined ? undefined : leftText(w.resetsAt - now);
  const reset = w.resetsAt === undefined ? L.resetsUnknown : L.resets(clockText(w.resetsAt, now), left ?? '');
  return (
    <li data-usage-window={w.id} data-state={state} className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-3">
        <Tooltip label={w.applies ? `${w.tooltip}. ${w.applies}` : w.tooltip}><span className="type-ui">{w.label}</span></Tooltip>
        {w.percent === undefined && !w.reached ? <NotReported /> : <span className="type-ui font-medium tabular-nums" data-testid="activity-limit-percent">{w.percent === undefined ? '' : `${w.percent}%`}</span>}
      </span>
      <WindowMeter w={w} />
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
        <Input size="sm" aria-label={L.balanceInput} inputMode="decimal" placeholder={L.balanceInput} value={text} autoFocus onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') set(); if (e.key === 'Escape') onDone(); }}
          className="w-44 tabular-nums" />
        <Button size="sm" variant="secondary" disabled={!ok} onClick={set}>{L.balanceSet}</Button>
      </div>
    </div>
  );
}

/**
 * A refresh that failed needs no action (the last figures stay as they were): ink and an info mark, when it was last checked, and Retry. Nothing red.
 * `text` is only given when there are no figures at all, so the words say why.
 */
function RefreshNote({ text, at, now, busy, onRetry, testId }: { text?: string; at: number | undefined; now: number; busy: boolean; onRetry: () => void; testId: string }) {
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 type-meta text-muted-foreground" data-testid={testId}>
      <Info aria-hidden className="size-icon-sm shrink-0" />
      {text ? <span>{text}</span> : null}
      <span className="tabular-nums">{at === undefined ? L.neverChecked : L.lastChecked(minutesAgo(at, now))}</span>
      <span aria-hidden>·</span>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onRetry}>{L.retry}</Button>
    </p>
  );
}

function WindowList({ windows, now }: { windows: readonly StripWindow[]; now: number }) {
  const [more, setMore] = useState(false);
  const ordered = [...windows].sort((x, y) => (y.percent ?? (y.reached ? 100 : -1)) - (x.percent ?? (x.reached ? 100 : -1)));
  const shown = more ? ordered : ordered.slice(0, 1);
  return (
    <ul className="flex flex-col gap-3">
      {shown.map((w) => <WindowBlock key={w.id} w={w} now={now} />)}
      {ordered.length > 1 ? (
        <li>
          <TextLink aria-expanded={more} className="inline-flex items-center gap-1 no-underline" onClick={() => setMore((v) => !v)}>
            <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 transition-quick', more && 'rotate-90')} />
            {more ? 'Show less' : plural(ordered.length - 1, 'more window')}
          </TextLink>
        </li>
      ) : null}
    </ul>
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
  const [pausedOpen, setPausedOpen] = useState(false);
  const shownPaused = pausedOpen ? paused : paused.slice(0, P.pausedNames);
  const actions = useActions();
  return (
    <KitCard variant="plain" data-testid="activity-limit-card" data-account={a.id} data-state={c.state} data-kind={c.kind} className="group relative flex h-full min-h-36 min-w-0 flex-col gap-3 overflow-hidden">
      <header className="flex min-w-0 items-center gap-2">
        {icon ? <BrandIcon id={icon} size="icon" /> : null}
        <h3 className="min-w-0 card-title"><Truncate text={a.label} /></h3>
        {a.label.trim().toLowerCase() === a.cli.trim().toLowerCase() ? null : <span className="shrink-0 type-meta text-muted-foreground" data-testid="activity-limit-cli">{a.cli}</span>}
        <span className="flex-1" />
        {entries.length > 0 ? <span className="opacity-0 transition-quick focus-within:opacity-100 group-hover:opacity-100">
          <DropdownMenu label={`${a.label} actions`} entries={entries} align="end" trigger={(p) => <IconButton {...p} label={`${a.label} actions`} size="sm" variant="quiet"><Ellipsis /></IconButton>} />
        </span> : null}
      </header>
      {c.kind === 'plan' ? <WindowList windows={a.windows} now={now} /> : null}
      {c.kind === 'failed' ? (
        <p data-testid="activity-limit-failed" className="mt-auto flex items-baseline gap-2 type-meta text-muted-foreground">
          <span className="min-w-0 truncate">{c.failure ?? L.neverRead}</span>
          <TextLink className="shrink-0 align-baseline" disabled={busy} onClick={onRecheck}>{L.retry}</TextLink>
        </p>
      ) : null}
      {c.kind === 'metered' ? <Metered a={a} daily={daily} now={now} /> : null}
      {editing ? <BalanceEditor id={a.id} onDone={() => setEditing(false)} /> : null}
      {reached ? (
        <PausedNote why={paused.length === 0 ? undefined : L.pausedWhy}>
          {paused.length === 0 ? L.pausedNone : (
            <ul className="flex flex-col gap-0.5">
              {shownPaused.map((s) => (
                <li key={s.id}><TextLink onClick={() => void actions.openChat(s.projectId, s.id)}>{s.title}</TextLink></li>
              ))}
              {!pausedOpen && paused.length > P.pausedNames ? (
                <li><Button size="sm" variant="ghost" onClick={() => setPausedOpen(true)}>{L.pausedMore(paused.length - P.pausedNames)}</Button></li>
              ) : null}
            </ul>
          )}
        </PausedNote>
      ) : null}
      {c.kind === 'plan' && a.check?.ok === false ? <RefreshNote testId="activity-limit-stale" at={a.check.at} now={now} busy={busy} onRetry={onRecheck} /> : null}
    </KitCard>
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
  const { cards, noLimit } = useMemo(() => limitCards(accounts, profiles), [accounts, profiles]);
  const noPlan = noLimit.filter((a) => a.check !== undefined || a.asOf !== undefined);
  const metered = cards.some((c) => c.kind === 'metered');
  const daily = useAsync(() => (metered ? client.call('usage.daily', { days: USAGE_PAGE.dailyDays }).catch(() => [] as UsageDailyRow[]) : Promise.resolve([] as UsageDailyRow[])), [client, metered, nonce]);
  const checked = newestCheck(accounts);
  const canCheck = accounts.some((a) => a.planWindows);
  return (
    <Region id="activity-limits" card={cards.length === 0} title={L.title} note={cards.length > 0 || checked !== undefined ? checkedHuman(checked, now) : undefined}
      actions={canCheck ? <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run()}><RefreshCw aria-hidden className="size-icon-sm" />{busy === 'all' ? L.rechecking : L.recheckAll}</Button> : undefined}>
      {!loaded && cards.length === 0 ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${P.limitCardMinRem}rem), 1fr))` }} aria-busy>
          {Array.from({ length: P.limitsSkeletonCards }, (_, i) => <Skeleton key={i} className="h-36 rounded-lg" />)}
        </div>
      ) : cards.length === 0 ? (
        <p className="type-ui text-muted-foreground" data-testid="activity-limits-none">{L.none}</p>
      ) : (
        <div className="grid items-stretch gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${P.limitCardMinRem}rem), 1fr))`, gridAutoRows: '1fr' }} data-testid="activity-limit-grid">
          {cards.map((c) => <Card key={c.account.id} c={c} now={now} busy={busy === c.account.id || busy === 'all'} onRecheck={() => void run(c.account.id)} daily={daily.data ?? []} />)}
        </div>
      )}
      {noPlan.length > 0 ? (
        <ul className="flex flex-col gap-1 type-meta text-muted-foreground" data-testid="activity-no-plan">
          {noPlan.map((a) => <li key={a.id}>{a.label} · {USAGE_ABSENT.notReported}</li>)}
        </ul>
      ) : null}
    </Region>
  );
}
