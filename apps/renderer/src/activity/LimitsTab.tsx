import { USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { creditOutlook } from '@idx/protocol/observability';
import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import type { UsageDailyRow } from '@idx/protocol/observability';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { startAccountMetaFeed, useAccountMeta } from '../accounts/meta';
import { cn } from '../lib/cn';
import { formatUsd } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Input, LimitMeter, Skeleton, TextLink, Tooltip, Truncate, limitDotTone, limitTextTone } from '../ui';
import { checkedHuman, newestCheck } from '../usage/barModel';
import { stripAccounts, type StripWindow } from '../usage/stripModel';
import { useRecheck } from '../usage/UsageBar';
import { spendOf } from '../usage/usagePageModel';
import { limitUsed } from '@idx/protocol/limit-view';
import { leftText, noLimitSentence, pausedChats, windowBar } from './limitsModel';
import { groupByAgent, limitsRows, visibleRows, type LimitsRow, type StateWord } from './limitsTable';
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
/** One grid for the head and every row, so the five columns line up. */
const GRID = 'grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_5.5rem_minmax(0,1.2fr)_minmax(0,1fr)] items-center gap-x-4 @max-4xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1.3fr)_5.5rem_minmax(0,1fr)] @max-4xl:[&>[data-col=others]]:hidden';

/** The state word wears the limit colour of its bar state (the one place limit colours come from); calm states stay quiet. */
const stateTone = (s: StateWord): string => (s === 'low' ? limitTextTone('near') : s === 'reached' ? limitTextTone('reached') : 'text-muted-foreground');

function SmallBar({ w }: { w: StripWindow }) {
  const bar = windowBar(w);
  const used = limitUsed(w.percent);
  const tip = `${w.label}: ${used === undefined ? L.state.notReported : L.used(used)}`;
  return (
    <Tooltip label={tip}>
      <span data-testid="limits-other-window" data-window={w.id} data-usage-window={w.id} className="flex min-w-0 shrink-0 items-center gap-2 type-caption text-muted-foreground" aria-label={tip}>
        <span className="max-w-20 truncate">{w.short}</span>
        <span className="flex w-14 items-center"><LimitMeter bar={bar} label={`${w.label} usage`} size="sm" /></span>
        <span className="tabular-nums">{used === undefined ? '' : `${used}%`}</span>
      </span>
    </Tooltip>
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

function Row({ r, agent, now, busy, onRecheck, spend }: { r: LimitsRow; /** The agent's name, when no heading above says it. */ agent: string | null; now: number; busy: boolean; onRecheck: () => void; spend: number | null | undefined }) {
  const main = r.main;
  const bar = main ? windowBar(main) : null;
  const used = main ? limitUsed(main.percent) : undefined;
  const resets = main?.resetsAt !== undefined && main.resetsAt > now ? leftText(main.resetsAt - now) : null;
  return (
    <div role="row" data-testid="limits-row" data-account={r.id} data-state={r.state} data-kind={r.kind} className={cn(GRID, 'min-h-12 border-t border-border px-2 py-2 type-ui')}>
      <span role="cell" className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-2">{agent ? <span data-testid="limits-agent" className="shrink-0 font-medium">{agent}</span> : null}<Truncate text={r.label} className={cn('min-w-0', agent ? 'text-muted-foreground' : 'font-medium')} /></span>
        {r.plan ? <Truncate text={r.plan} className="type-meta text-muted-foreground" data-testid="limits-plan" /> : null}
      </span>
      <span role="cell" data-col="window" data-usage-window={main?.id} className="flex min-w-0 flex-col gap-1">
        {r.kind === 'metered' ? (spend === undefined ? <span className="type-meta text-muted-foreground">{L.state.notReported}</span> : spend === null ? <span className="type-meta text-muted-foreground">{L.state.notReported}</span> : <span className="tabular-nums">{L.metered(formatUsd(spend))}</span>)
          : bar && bar.state !== 'unknown' ? (
            <>
              <span className="flex min-w-0 items-baseline gap-2">
                <span data-testid="limits-used" className={cn('tabular-nums', limitTextTone(bar.state === 'ok' ? 'ok' : bar.state))}>{bar.state === 'reached' ? L.state.reached : L.used(used ?? 0)}</span>
                <Truncate text={main!.label} className="min-w-0 type-meta text-muted-foreground" data-testid="limits-window-name" />
              </span>
              <LimitMeter bar={bar} label={`${main!.label} usage`} size="sm" attrs={{ 'data-testid': 'limits-meter' }} />
            </>
          ) : <span className="type-meta text-muted-foreground">{L.state.notReported}</span>}
      </span>
      <span role="cell" data-testid="limits-resets" className="tabular-nums text-muted-foreground">{resets ?? (main ? L.resetsUnknown : '')}</span>
      <span role="cell" data-col="others" className="flex min-w-0 flex-wrap items-center gap-2">{r.others.map((w) => <SmallBar key={w.id} w={w} />)}</span>
      <span role="cell" className="flex min-w-0 flex-wrap items-center gap-x-2" data-testid="limits-state">
        {r.state === 'low' ? <span aria-hidden data-testid="limits-dot" className={cn('size-1.5 shrink-0 rounded-full', limitDotTone('near'))} /> : null}
        {r.state === 'failed' ? (
          <Tooltip bare label={r.failure ?? ''}><span className="flex flex-wrap items-baseline gap-x-2"><span className="text-muted-foreground">{L.state.failed}</span><span aria-hidden>·</span><Button size="sm" variant="ghost" disabled={busy} onClick={onRecheck}>{L.tryAgain}</Button></span></Tooltip>
        ) : r.state === 'notReported' ? null : <span className={stateTone(r.state)}>{L.state[r.state]}</span>}
      </span>
    </div>
  );
}

/**
 * ticket 1602: the limits, first on the Usage page. One table: accounts grouped by agent (higher plans first), the tightest window as a bar that fills with what is used,
 * when it resets, the other windows as small bars in the same row, and the state in words. Accounts that used nothing this week are one line. Under
 * it, "Used before each reset" from the stored readings.
 */
export function LimitsTab({ nonce, title }: { nonce: number; title: string }) {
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
  const groups = useMemo(() => groupByAgent(view.rows), [view.rows]);
  const metered = rows.some((r) => r.kind === 'metered');
  const daily = useLive<UsageDailyRow[]>(() => (metered ? client.call('usage.daily', { days: USAGE_PAGE.dailyDays }).catch(() => [] as UsageDailyRow[]) : Promise.resolve([] as UsageDailyRow[])), [client, metered, nonce]);
  const credit = usePrefs((s) => s.usageCredit);
  const spend = (id: string): number | null | undefined => (daily.data ? spendOf(daily.data, id, now, credit[id]?.since).month : undefined);
  const checked = newestCheck(accounts);
  const canCheck = accounts.some((a) => a.planWindows);
  return (
    <div data-testid="activity-limits" className="@container flex min-w-0 flex-col gap-8">
      <section aria-label={L.columns.account} className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="mr-auto card-title text-foreground">{title}</h2>
          <span data-testid="limits-checked" className="type-meta text-muted-foreground">{checked === undefined ? L.neverChecked : checkedHuman(checked, now)}</span>
          {canCheck ? <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run()}><RetryIcon aria-hidden className="size-icon-sm" />{busy === 'all' ? L.rechecking : L.recheckAll}</Button> : null}
        </div>
        {!loaded && rows.length === 0 ? <div className="flex flex-col gap-2" aria-busy>{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div> : rows.length === 0 ? (
          <p data-testid="limits-none" className="type-ui text-muted-foreground">{L.state.notReported}</p>
        ) : (
          <div role="table" aria-label={L.columns.account} data-testid="limits-table" className="min-w-0">
            <div role="row" className={cn(GRID, 'px-2 pb-1 type-meta font-medium text-muted-foreground')}>
              <span role="columnheader">{L.columns.account}</span>
              <span role="columnheader">{L.columns.window}</span>
              <span role="columnheader">{L.columns.resets}</span>
              <span role="columnheader" data-col="others">{L.columns.others}</span>
              <span role="columnheader">{L.columns.state}</span>
            </div>
            {groups.map((g) => (
              <Fragment key={g.agent}>
                {/* ticket 1899: a heading only where it groups something; an agent's one account says the agent itself. */}
                {g.rows.length > 1 ? <div role="row" className="px-2 pt-4 pb-1"><h3 role="rowheader" data-testid="limits-agent" className="group-label text-muted-foreground">{g.agent} <span className="font-normal">· {L.accounts(g.rows.length)}</span></h3></div> : null}
                {g.rows.map((r) => (
                  <Fragment key={r.id}>
                    <Row r={r} agent={g.rows.length === 1 && g.agent !== r.label ? g.agent : null} now={now} busy={busy === r.id || busy === 'all'} onRecheck={() => void run(r.id)} spend={spend(r.id)} />
                    {r.kind === 'metered' ? <BalanceLine id={r.id} spend={daily.data ?? []} month={spend(r.id) ?? null} now={now} /> : null}
                    {r.state === 'reached' ? <PausedLine id={r.id} now={now} /> : null}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </div>
        )}
        {view.folded > 0 || showAll && visibleRows(rows, false).folded > 0 ? (
          <p data-testid="limits-unused" className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground">
            <span>{L.unusedLine(visibleRows(rows, false).folded)}</span><span aria-hidden>·</span>
            <Button size="sm" variant="ghost" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>{showAll ? L.hideUnused : L.showAll}</Button>
          </p>
        ) : null}
        {noLimit.length > 0 ? <p data-testid="limits-no-plan" className="type-meta text-muted-foreground">{noLimitSentence(noLimit.map((a) => a.label))}</p> : null}
        <RefreshLine testId="limits-status" updating={false} failed={daily.failed} onRetry={daily.retry} />
      </section>
      <ResetHistory nonce={nonce} accounts={accounts.map((a) => ({ id: a.id, label: a.label }))} now={now} />
    </div>
  );
}
