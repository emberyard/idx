import { ACCOUNT_KIND_INFO, UNITS, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { creditOutlook } from '@idx/protocol/observability';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { UsageDailyRow } from '@idx/protocol/observability';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { startAccountMetaFeed, useAccountMeta } from '../accounts/meta';
import { cn } from '../lib/cn';
import { formatUsd } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Card as KitCard, Input, LimitMeter, Skeleton, TextLink, Tooltip, Truncate, limitTextTone } from '../ui';
import { railProps } from '../ui/attentionVisual';
import { accountKind } from '../accounts/parts';
import { checkedHuman, isPlainWindow, limitColumns, newestCheck, resetParts } from '../usage/barModel';
import { CREDIT_ROLES, stripAccounts, type StripAccount, type StripWindow } from '../usage/stripModel';
import { useRecheck } from '../usage/UsageBar';
import { spendOf } from '../usage/usagePageModel';
import { noLimitSentence, pausedChats, windowBar } from './limitsModel';
import { groupByAgent, limitsRows, visibleRows, type LimitsRow } from './limitsTable';
import { ResetHistory } from './ResetHistory';
import { useLive } from './useLive';
import { RefreshLine } from './RefreshLine';
import { usePrefs } from '../theme/prefs';
import { RetryIcon } from '../ui/icons';

const AL = ACTIVITY_TABS.limits;
const OLD = USAGE_ACTIVITY.page.copy.limits;
/** Words of the balance editor come from the page's existing table; the table's own words from the tabs table. */
const L = { ...AL, balance: OLD.balance, balanceLeft: OLD.balanceLeft, balanceInput: OLD.balanceInput, balanceSet: OLD.balanceSet, setBalance: OLD.setBalance, clearBalance: OLD.clearBalance, estimated: OLD.estimated, spentSince: OLD.spentSince } as const;
const PL = USAGE_ACTIVITY.page.copy.limits;
/** One grid for the head and every row: account, the 5-hour window, the week. */
const GRID = 'grid grid-cols-[minmax(0,1fr)_calc(var(--spacing)*65)_calc(var(--spacing)*65)] items-start gap-x-6 @max-3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] @max-3xl:gap-x-3';

/** When a window refills: how long until then inside a day, else the day and time. Undefined = not reported or already past. */
function resetWords(at: number | undefined, now: number): string | undefined {
  const parts = resetParts(at, now);
  if (at === undefined || !parts) return undefined;
  const mins = Math.ceil((at - now) / UNITS.minuteMs);
  return mins < UNITS.hoursPerDay * UNITS.minutesPerHour ? L.resetsIn(Math.floor(mins / UNITS.minutesPerHour), mins % UNITS.minutesPerHour) : L.resetsAt(parts.absolute);
}

/** One window: what is left, the bar, when it refills. `named` says the window where the column head does not. */
function Cell({ w, column, now, named = false, extra, className }: { w: StripWindow | null; column?: 'session' | 'weekly'; now: number; named?: boolean; extra?: string | undefined; className?: string }) {
  const bar = w ? windowBar(w) : null;
  if (!w || !bar || bar.state === 'unknown') return <span role="cell" data-col={column} className={cn('type-meta text-subtle-foreground', className)}>{L.state.notReported}</span>;
  const meta = [named ? w.label : undefined, resetWords(w.resetsAt, now) ?? L.resetsUnknown].filter(Boolean).join(' · ');
  return (
    <span role="cell" data-col={column} data-usage-window={w.id} className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span data-testid="limits-used" className={cn('type-ui font-medium tabular-nums', limitTextTone(bar.state === 'ok' ? 'ok' : bar.state))}>{bar.figure}</span>
        {bar.word ? <span data-testid="limits-state" className={cn('type-caption', limitTextTone(bar.state))}>{bar.word}</span> : null}
        {extra ? <span data-testid="limits-state" className="type-meta text-muted-foreground">{extra}</span> : null}
      </span>
      <LimitMeter bar={bar} label={`${w.label} usage`} size="sm" attrs={{ 'data-testid': 'limits-meter' }} />
      <span data-testid="limits-resets" className="type-meta tabular-nums text-subtle-foreground">{meta}</span>
    </span>
  );
}

/** A pay-per-token account's balance: what the person typed, what was spent since, and what is left (the one estimate, tagged). Set and Clear live here. */
function BalanceLine({ id, spend, month, now }: { id: string; spend: readonly UsageDailyRow[]; month: number | null; now: number }) {
  const credit = usePrefs((s) => s.usageCredit[id]);
  const update = usePrefs((s) => s.update);
  const [editing, setEditing] = useState(false);
  const since = spendOf(spend, id, now, credit?.since).sinceCredit;
  const left = credit ? creditOutlook({ start: credit.amount, spent: since ?? 0, spentLastDays: 0, days: USAGE_PAGE.creditAverageDays, now }).left : null;
  const clear = (): void => { const { [id]: _drop, ...rest } = usePrefs.getState().usageCredit; update({ usageCredit: rest }); };
  return (
    <div data-testid="limits-balance" data-setting-key="usageCredit" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-2 type-meta text-muted-foreground">
      {month !== null ? <span className="tabular-nums">{L.metered(formatUsd(month))}</span> : null}
      {credit ? <span className="tabular-nums">{L.balance} {formatUsd(credit.amount)}{since === null ? null : ` · ${L.spentSince(formatUsd(since))}`}{left !== null ? <> · {L.balanceLeft} <span className="font-medium text-foreground">{formatUsd(left)}</span> <span className="rounded-sm border border-border px-1 type-caption">{L.estimated}</span></> : null}</span> : null}
      {editing ? <BalanceEditor id={id} onDone={() => setEditing(false)} /> : <Button size="sm" variant="ghost" data-testid="limits-set-balance" onClick={() => setEditing(true)}>{L.setBalance}</Button>}
      {credit && !editing ? <Button size="sm" variant="ghost" onClick={clear}>{L.clearBalance}</Button> : null}
    </div>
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
    <span className="flex flex-wrap items-center gap-2" data-testid="limits-balance-editor">
      <Input size="sm" aria-label={L.balanceInput} inputMode="decimal" placeholder={L.balanceInput} value={text} autoFocus onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') set(); if (e.key === 'Escape') onDone(); }} className="w-44 tabular-nums" />
      <Button size="sm" variant="secondary" disabled={!ok} onClick={set}>{L.balanceSet}</Button>
    </span>
  );
}

/** A reached account names the chats it stopped (inferred here, no agent reports them). */
function PausedLine({ id, now }: { id: string; now: number }) {
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const usage = useAccountMeta((s) => s.usage[id]);
  const actions = useActions();
  const paused = useMemo(() => pausedChats(id, usage, sessions, messages, now), [id, usage, sessions, messages, now]);
  return (
    <p data-testid="limits-paused" data-inferred aria-description={paused.length === 0 ? undefined : PL.pausedWhy} className="flex flex-wrap items-center gap-x-2 px-2 pb-2 type-meta text-muted-foreground">
      {paused.length === 0 ? PL.pausedNone : paused.slice(0, 5).map((s) => <TextLink key={s.id} onClick={() => void actions.openChat(s.projectId, s.id)}>{s.title}</TextLink>)}
    </p>
  );
}

function Row({ r, account, plan, kind, now, busy, onRecheck, spend }: { r: LimitsRow; account: StripAccount | undefined; plan: string | null; /** What kind of account it is, in the name's hover. */ kind: string | null; now: number; busy: boolean; onRecheck: () => void; spend: number | null | undefined }) {
  const { session, weekly } = limitColumns(r.kind === 'plan' ? account : undefined);
  // Every other window the agent reported (a model's own week, a group, a month): a low or reached one, or all of them when neither column
  // has a figure, gets its own bar and reset under its name; a calm one is a line under the account.
  const others = (account?.windows ?? []).filter((w) => w !== session && w !== weekly && !CREDIT_ROLES.has(w.role) && (w.percent !== undefined || w.reached));
  const columns = session !== null || weekly !== null;
  const drawn = others.filter((w) => !columns || windowBar(w).state !== 'ok');
  const named = columns ? drawn : drawn.slice(1);
  const lone = columns ? null : drawn[0] ?? null;
  const rail = r.state === 'reached' ? 'failed' : r.state === 'low' ? 'needs' : undefined;
  const title = r.label.startsWith(r.agent) ? r.label : `${r.agent} · ${r.label}`;
  const whole = 'col-span-2 type-meta text-subtle-foreground';
  return (
    <div role="row" data-testid="limits-row" data-account={r.id} data-state={r.state} data-kind={r.kind} {...railProps(rail)} className={cn(GRID, 'min-h-18 border-t border-separator py-3', rail && '-ml-2 pl-2')}>
      <span role="cell" className="flex min-w-0 flex-col">
        {/* ticket 2048: a name takes the lines it needs, so two accounts that start alike stay apart. */}
        <Truncate data-testid="limits-agent" text={title} full={kind ? `${title} \u00b7 ${kind}` : undefined} lines={3} className="type-verb" />
        {plan ? <Truncate text={plan} className="type-meta text-subtle-foreground" data-testid="limits-plan" /> : null}
        {others.filter((w) => !drawn.includes(w)).map((w) => (
          <span key={w.id} data-testid="limits-other-window" data-usage-window={w.id} className="type-meta text-muted-foreground">{[w.label, windowBar(w).figure, resetWords(w.resetsAt, now)].filter(Boolean).join(' · ')}</span>
        ))}
      </span>
      {r.kind === 'metered' ? <span role="cell" className={whole}>{spend === undefined || spend === null ? L.state.notReported : L.metered(formatUsd(spend))}</span>
        : r.state === 'failed' ? (
          <span role="cell" data-testid="limits-state" className={cn(whole, 'flex flex-wrap items-baseline gap-x-2')}>
            <Tooltip bare label={r.failure ?? ''}><span>{L.state.failed}</span></Tooltip><span aria-hidden>·</span><Button size="sm" variant="ghost" disabled={busy} onClick={onRecheck}>{L.tryAgain}</Button>
          </span>
        ) : lone ? <Cell w={lone} now={now} named className="col-span-2" />
          : !columns ? <span role="cell" data-testid="limits-state" className={whole}>{L.state.notReported}</span>
            : <><Cell w={session} column="session" now={now} named={session !== null && !isPlainWindow(session)} /><Cell w={weekly} column="weekly" now={now} named={weekly !== null && !isPlainWindow(weekly)} extra={r.state === 'use' ? L.state.use : undefined} /></>}
      {named.map((w) => <Cell key={w.id} w={w} now={now} named className="col-span-2 col-start-2" />)}
    </div>
  );
}

/**
 * ticket 1602: the limits, first on the Usage page. One table: accounts grouped by agent, in the order Settings lists them, the tightest window as a bar that fills with what is left,
 * when it resets, the other windows as small bars in the same row, and the state in words. Accounts that used nothing this week are one line.
 */
export function LimitsTab({ nonce }: { nonce: number }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const loaded = useAccountMeta((s) => s.loaded);
  const now = useNow(USAGE_PAGE.tickMs);
  const { busy, run } = useRecheck();
  const [showAll, setShowAll] = useState(false);
  useEffect(() => startAccountMetaFeed(client), [client]);
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  const plans = useMemo(() => Object.fromEntries(Object.entries(details).map(([id, d]) => [id, d?.plan])), [details]);
  const { rows, noLimit } = useMemo(() => limitsRows(accounts, profiles, plans, now), [accounts, profiles, plans, now]);
  const view = useMemo(() => visibleRows(rows, showAll), [rows, showAll]);
  const ordered = useMemo(() => { const at = (id: string): number => profiles.findIndex((p) => p.id === id); return groupByAgent([...view.rows].sort((a, b) => at(a.id) - at(b.id))).flatMap((g) => g.rows); }, [view.rows, profiles]);
  const metered = rows.some((r) => r.kind === 'metered');
  const daily = useLive<UsageDailyRow[]>(() => (metered ? client.call('usage.daily', { days: USAGE_PAGE.dailyDays }).catch(() => [] as UsageDailyRow[]) : Promise.resolve([] as UsageDailyRow[])), [client, metered, nonce]);
  const credit = usePrefs((s) => s.usageCredit);
  const spend = (id: string): number | null | undefined => (daily.data ? spendOf(daily.data, id, now, credit[id]?.since).month : undefined);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const kindName = (id: string): string | null => { const p = profiles.find((x) => x.id === id); return p ? ACCOUNT_KIND_INFO[accountKind(p)].label : null; };
  const folded = visibleRows(rows, false).folded;
  // ticket 2048: one short line for every account not drawn; Show all draws them and names the ones whose agent reports no plan limits.
  const quiet = folded + noLimit.length;
  const foot = quiet === 0 ? null : showAll ? (noLimit.length > 0 ? noLimitSentence(noLimit.map((a) => a.label)) : '') : `${L.unusedLine(quiet)}.`;
  return (
    <div data-testid="activity-limits" className="@container flex min-w-0 flex-col gap-4">
      <section aria-label={L.columns.account} className="flex min-w-0 flex-col gap-3">
        {!loaded && rows.length === 0 ? <div className="flex flex-col gap-2" aria-busy>{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div> : rows.length === 0 ? (
          <p data-testid="limits-none" className="type-ui text-muted-foreground">{L.state.notReported}</p>
        ) : (
          <KitCard padded={false} className="px-4">
            <div role="table" aria-label={L.columns.account} data-testid="limits-table" className="min-w-0">
              <div role="row" className={cn(GRID, 'py-2 type-meta font-medium text-subtle-foreground')}>
                <span role="columnheader">{L.columns.account}</span>
                <span role="columnheader">{L.fiveHour}</span>
                <span role="columnheader">{L.week}</span>
              </div>
              {ordered.map((r) => (
                <Fragment key={r.id}>
                  <Row r={r} account={byId.get(r.id)} plan={r.plan ?? (r.kind === 'metered' ? kindName(r.id) : null)} kind={kindName(r.id)} now={now} busy={busy === r.id || busy === 'all'} onRecheck={() => void run(r.id)} spend={spend(r.id)} />
                  {r.kind === 'metered' ? <BalanceLine id={r.id} spend={daily.data ?? []} month={spend(r.id) ?? null} now={now} /> : null}
                  {r.state === 'reached' ? <PausedLine id={r.id} now={now} /> : null}
                </Fragment>
              ))}
            </div>
            {foot !== null ? (
              <div data-testid="limits-unused" className="flex min-h-11 items-center gap-2 border-t border-separator">
                <p className="min-w-0 flex-1 type-meta text-subtle-foreground">{foot}</p>
                <Button size="sm" variant="quiet" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>{showAll ? L.hideUnused : L.showAll}</Button>
              </div>
            ) : null}
          </KitCard>
        )}
        <RefreshLine testId="limits-status" updating={false} failed={daily.failed} onRetry={daily.retry} />
      </section>
    </div>
  );
}

/** ticket 2036: the page head's "Checked just now" and "Re-check all" for the plan limits. */
export function LimitsHead({ busy, onRecheck }: { busy: boolean; onRecheck: () => void }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_PAGE.tickMs);
  useEffect(() => startAccountMetaFeed(client), [client]);
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  const checked = newestCheck(accounts);
  return (
    <>
      <span data-testid="limits-checked" className="type-meta text-subtle-foreground">{checked === undefined ? L.neverChecked : checkedHuman(checked, now)}</span>
      <Button size="sm" variant="secondary" disabled={busy} onClick={onRecheck}><RetryIcon aria-hidden />{busy ? L.rechecking : L.recheckAll}</Button>
    </>
  );
}

/** ticket 2036: what was left at each reset, under History. */
export function ResetsLeft({ nonce }: { nonce: number }) {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_PAGE.tickMs);
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  return <ResetHistory nonce={nonce} accounts={accounts.map((a) => ({ id: a.id, label: a.label }))} now={now} />;
}
