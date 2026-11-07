import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { USAGE_ABSENT, USAGE_PAGE, USAGE_SAMPLES, usageAbsentCommand } from '#config';

import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { creditOutlook } from '@idx/protocol/observability';
import { BrandIcon } from '../ui/BrandIcon';
import { capabilitiesOf } from '../accounts/capabilities';
import { resetText, startAccountMetaFeed, useAccountMeta, whenText } from '../accounts/meta';
import { formatDuration, formatTokens, formatUsd } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { checkedText } from '../usage/barModel';
import { ActivityPanel } from '../usage/ActivityPanel';
import { Bar } from '../usage/UsageStrip';
import { runOutOf, sinceOf, spendOf, topEaters } from '../usage/usagePageModel';
import { cliNameOf, stripAccounts, type StripAccount, type StripWindow } from '../usage/stripModel';
import { Button, Switch } from '../ui';
import type { Profile } from '../host/rpc';
import type { UsageSample } from '@idx/protocol/schemas';

const C = USAGE_PAGE.copy;

/** Per-CLI reading. Absent in settings means on. */
function ReaderSwitches() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const s = settings.data;
  const on = (key: 'readGrokUsage' | 'readCursorUsage' | 'readAgyUsage', checked: boolean) => {
    void client.call('settings.set', { [key]: checked }).then(() => settings.retry(), () => undefined);
  };
  if (!s) return null;
  const row = (key: 'readGrokUsage' | 'readCursorUsage' | 'readAgyUsage', label: string) => (
    <div className="flex items-center justify-between gap-3 py-1" data-usage-switch={key}>
      <span className="text-sm text-foreground">{label}</span>
      <Switch aria-label={label} checked={s[key] !== false} onChange={(e) => on(key, e.target.checked)} />
    </div>
  );
  return (
    <details className="w-full">
      <summary className="cursor-pointer rounded-md text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="usage-readers-note">{C.readersTitle}</summary>
      <p className="mt-2 max-w-prose text-xs text-muted-foreground">{C.readersNote}</p>
      <div className="mt-2 flex max-w-md flex-col">
        {row('readGrokUsage', C.readSwitch.grok)}
        {row('readCursorUsage', C.readSwitch.cursor)}
        {row('readAgyUsage', C.readSwitch.antigravity)}
      </div>
    </details>
  );
}

/** Small "Reported" / "Estimated" tag: every number says who worked it out. */
const Tag = ({ estimated }: { estimated?: boolean }) => (
  <span className="rounded-sm border border-border px-1 text-2xs text-muted-foreground" data-usage-tag={estimated ? 'estimated' : 'reported'}>{estimated ? C.estimated : C.measured}</span>
);

const paceText = (w: StripWindow): string =>
  w.pace === 'ahead' ? C.paceAhead(Math.abs(w.paceGap ?? 0)) : w.pace === 'under' ? C.paceUnder(Math.abs(w.paceGap ?? 0)) : w.pace === 'on' ? C.paceOn : C.paceUnknown;

function WindowRow({ w, accountId, samples, now }: { w: StripWindow; accountId: string; samples: readonly UsageSample[]; now: number }) {
  const out = runOutOf(w, samples, accountId, now);
  const reset = w.resetsAt === undefined ? C.resetUnknown : C.resets(whenText(w.resetsAt, now), (resetText(w.resetsAt, now) ?? '').replace(/^resets (in )?/i, ''));
  return (
    <li data-usage-window={w.id} className="flex flex-col gap-1">
      <span className="flex items-center justify-between gap-2 text-sm"><span title={w.tooltip}>{w.label}</span>
        <span className="tabular-nums">{w.reached ? C.limitReached : w.percent !== undefined && Number.isFinite(w.percent) ? `${w.percent}%` : C.notReported}</span></span>
      <Bar w={w} />
      {w.applies ? <span className="text-xs text-muted-foreground">{w.applies}</span> : null}
      <span className="text-xs text-muted-foreground">{reset} · {paceText(w)}</span>
      <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" data-testid="usage-projection">
        {out.kind === 'unknown' ? null : <Tag estimated />}
        {out.kind === 'runs-out' ? C.runsOut(whenText(out.at, now)) : out.kind === 'fine' ? C.fine : C.projectionUnknown}
      </span>
    </li>
  );
}

/** A CLI that cannot report a plan window: one plain sentence. Anything else keeps the older sentence. */
function AbsentNote({ cli, style }: { cli: string; style: string }) {
  const command = usageAbsentCommand(cli);
  if (command !== undefined) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="usage-absent">
        {USAGE_ABSENT.notReported}
      </p>
    );
  }
  const name = cli.trim();
  return <p className="text-sm text-muted-foreground">{style === 'tokens-cost' ? (name ? C.countOnly(name) : C.limitsNotReported) : (name ? C.notReportedBy(name) : C.limitsNotReported)}</p>;
}

function Header({ a, p, kind, busy, onCheck }: { a?: StripAccount | undefined; p: Profile; kind: string; busy: boolean; onCheck?: (() => void) | undefined }) {
  const sub = (a?.cli ?? kind).trim();
  const showSub = sub !== '' && sub.toLowerCase() !== p.label.trim().toLowerCase();
  const icon = brandIconForAccountKind(p.kind ?? p.provider);
  return (
    <header className="flex items-center gap-2">
      {icon ? <BrandIcon id={icon} size="icon" /> : null}
      <b className="min-w-0 truncate text-sm" title={p.label}>{p.label}</b>
      {showSub ? <span data-usage-cli className="shrink-0 text-xs text-muted-foreground">{sub}</span> : null}
      <span className="flex-1" />
      {onCheck ? <Button size="xs" variant="outline" disabled={busy} onClick={onCheck} aria-label={`${C.recheck} ${p.label}`}><RefreshCw aria-hidden className="size-icon-sm" />{busy ? C.rechecking : C.recheck}</Button> : null}
    </header>
  );
}

function Credit({ p, daily, now }: { p: Profile; daily: ReturnType<typeof spendOf>; now: number }) {
  const credit = usePrefs((s) => s.usageCredit[p.id]);
  const update = usePrefs((s) => s.update);
  const [text, setText] = useState('');
  const amount = Number(text.replace(/[^0-9.]/g, ''));
  const amountOk = text.trim() !== '' && Number.isFinite(amount) && amount > 0;
  const set = (): void => {
    if (!amountOk) return;
    update({ usageCredit: { ...usePrefs.getState().usageCredit, [p.id]: { amount, since: Date.now() } } });
    setText('');
  };
  const clear = (): void => { const { [p.id]: _drop, ...rest } = usePrefs.getState().usageCredit; update({ usageCredit: rest }); };
  const out = credit ? creditOutlook({ start: credit.amount, spent: daily.sinceCredit ?? 0, spentLastDays: daily.sinceDays ?? 0, days: USAGE_PAGE.creditAverageDays, now }) : undefined;
  return (
    <div className="flex flex-col gap-1.5" data-usage-credit>
      {out ? (
        <>
          <p className="flex items-baseline gap-2 text-sm"><span className="text-muted-foreground">{C.creditLeft}</span><b className="tabular-nums">{formatUsd(out.left)}</b><Tag estimated /></p>
          {out.runsOutAt !== null && out.perDay !== null ? <p className="text-xs text-muted-foreground">{C.creditRunsOut(new Date(out.runsOutAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), formatUsd(out.perDay))}</p> : null}
          <div><Button size="xs" variant="ghost" onClick={clear}>{C.creditClear}</Button></div>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{C.creditHelp}</p>
          <div className="flex items-center gap-2">
            <input aria-label={C.creditInput} inputMode="decimal" placeholder={C.creditInput} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') set(); }}
              className="h-control-sm w-40 rounded-md border border-border bg-background px-2 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <Button size="xs" variant="outline" disabled={!amountOk} onClick={set}>{C.creditSet}</Button>
          </div>
        </>
      )}
    </div>
  );
}

const money = (v: number | null): string => (v === null ? C.costNone : formatUsd(v));

export function UsagePage() {
  const client = useClient();
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  // The account list is read at window start. An account added afterwards (another window, or the host) shows up when this page opens.
  useEffect(() => { void actions.refreshProfiles(); }, [actions]);
  const sessions = useIdx((s) => s.sessions);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_PAGE.tickMs);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => startAccountMetaFeed(client), [client]);
  const accounts = useMemo(() => stripAccounts(profiles, usage, details, now), [profiles, usage, details, now]);
  // Share of week is a seven-day split. A second Today / This month control next to Activity's range contradicted that column.
  const since = useMemo(() => sinceOf(USAGE_PAGE.defaultRange, Date.now()), [nonce]);
  const samples = useAsync(() => client.call('usage.samples', { sinceMs: Date.now() - USAGE_PAGE.projectionLookbackMs }).catch(() => [] as UsageSample[]), [client, nonce]);
  const daily = useAsync(() => client.call('usage.daily', { days: USAGE_PAGE.dailyDays }).catch(() => []), [client, nonce]);
  const eaters = useAsync(() => client.call('usage.eaters', { sinceMs: since }).catch(() => ({ rows: [], unassigned: [] })), [client, since, nonce]);
  const time = useAsync(() => client.call('time.summary', { from: since, to: Date.now() }).catch(() => null), [client, since, nonce]);
  const agentMs = useMemo(() => new Map((time.data?.sessions ?? []).map((r) => [r.sessionId ?? '', r.agent])), [time.data]);

  const recheck = async (accountId?: string): Promise<void> => {
    setBusy(accountId ?? '*');
    try { await client.call('usage.recheck', accountId ? { accountId } : {}); } catch { /* the card says it kept the last figures */ }
    setBusy(null);
    setNonce((n) => n + 1);
  };
  const rows = eaters.data ? topEaters(eaters.data, all) : [];
  const labelOf = (id: string): string => profiles.find((p) => p.id === id)?.label ?? '';
  const planCount = accounts.filter((a) => a.planWindows).length;
  const unread = profiles.filter((p) => {
    const caps = capabilitiesOf(p);
    if (caps.usageStyle !== 'plan-windows') return false;
    const a = accounts.find((x) => x.id === p.id);
    const check = usage[p.id]?.check;
    const failed = !!(check && !check.ok);
    return !(a && a.windows.length > 0) && !failed;
  });

  return (
    <div className="flex flex-col gap-8" data-usage-page>
      <ActivityPanel />

      <section className="flex flex-col gap-3" data-usage-eaters>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="section-title flex-1">{C.eatTitle}</h2>
          <span className="text-xs text-muted-foreground">{USAGE_PAGE.ranges.find((r) => r.id === USAGE_PAGE.defaultRange)?.label}</span>
        </div>
        {eaters.status === 'loading' && !eaters.data ? <p className="text-sm text-muted-foreground">{C.loading}</p> : eaters.status === 'error' ? <p className="text-sm text-error-foreground" role="alert">{eaters.error ?? C.loading}</p> : rows.length === 0 ? <p className="text-sm text-muted-foreground">{C.eatEmpty}</p> : (
            <div className="max-w-full overflow-x-auto border-b border-border">
              <table className="w-full table-fixed border-separate border-spacing-0 text-sm [&_td]:border-t [&_td]:border-border [&_th]:align-bottom">
                <thead><tr className="text-left text-xs text-muted-foreground">
                  <th className="sticky left-0 z-10 w-[36%] whitespace-normal break-words bg-background px-3 py-2 font-normal">{C.colChat}</th>
                  <th className="w-[14%] px-3 py-2 font-normal">{C.colAccount}</th>
                  <th className="w-[16%] whitespace-nowrap px-3 py-2 text-right font-normal" title={C.eatLead}>{C.colShare}</th>
                  <th className="w-[12%] px-3 py-2 text-right font-normal">{C.colTokens}</th>
                  <th className="w-[12%] whitespace-nowrap px-3 py-2 text-right font-normal">{C.colTime}</th>
                  <th className="w-[10%] px-3 py-2 text-right font-normal">{C.colCost}</th></tr></thead>
                <tbody>
                  {rows.map((r) => {
                    const session = sessions[r.sessionId];
                    const title = session?.title ?? C.deletedChat;
                    return (
                    <tr key={`${r.sessionId}:${r.accountId ?? ''}`} data-eater={r.sessionId} className="group hover:bg-hover">
                      <td className="sticky left-0 bg-background px-3 py-2 align-top group-hover:bg-hover">
                        {session ? <button type="button" className="whitespace-normal break-words text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void actions.openChat(session.projectId, r.sessionId)}>{title}</button> : title}
                      </td>
                      <td className="px-3 py-2 align-top text-muted-foreground">{r.accountId ? labelOf(r.accountId) : ''}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums">{r.sharePercent === null ? <span className="text-muted-foreground" title={C.notReported}><span className="sr-only">{C.notReported}</span>—</span> : `${r.sharePercent.toFixed(1)}%`}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums">{r.tokens === null ? <span className="text-muted-foreground" title={C.notReported}><span className="sr-only">{C.notReported}</span>—</span> : formatTokens(r.tokens)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums">{agentMs.has(r.sessionId) ? formatDuration(agentMs.get(r.sessionId)!) : <span className="text-muted-foreground" title={C.notReported}><span className="sr-only">{C.notReported}</span>—</span>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.costUsd === null ? <span className="text-muted-foreground">{C.plan}</span> : formatUsd(r.costUsd)}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        {(eaters.data?.rows.length ?? 0) > USAGE_PAGE.eatersTop ? <div><Button size="xs" variant="ghost" onClick={() => setAll(!all)}>{all ? C.showFewer : C.showAll(eaters.data!.rows.length)}</Button></div> : null}
        {(eaters.data?.unassigned ?? []).map((u) => <p key={u.accountId} className="text-xs text-muted-foreground" data-testid="usage-unassigned">{labelOf(u.accountId)}: {C.unassigned(Math.round(u.percent))}</p>)}
      </section>

      <section className="flex flex-col gap-3" data-usage-plans aria-label={C.lead}>
        {accounts.some((a) => a.windows.length > 0) ? (
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="section-title flex-1">Plans</h2>
            {planCount > 0 ? <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void recheck()}><RefreshCw aria-hidden className="size-icon-sm" />{busy === '*' ? C.rechecking : C.recheckAll}</Button> : null}
          </div>
        ) : null}
        {accounts.some((a) => a.windows.length > 0) ? <p className="text-sm text-muted-foreground">{C.lead}</p> : null}
        {unread.length > 0 ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground" data-usage-unread>
            <span>{unread.map((p) => p.label).join(', ')} · {C.neverRead}</span>
            {planCount > 0 && !accounts.some((a) => a.windows.length > 0) ? <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => void recheck()}><RefreshCw aria-hidden className="size-icon-sm" />{busy === '*' ? C.rechecking : C.recheckAll}</Button> : null}
          </p>
        ) : null}
        {profiles.length === 0 ? <p className="text-sm text-muted-foreground">{C.nothing}</p> : (
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, var(--usage-card-min, 22rem)), 1fr))' }} data-usage-cards>
            {profiles.map((p) => {
              const a = accounts.find((x) => x.id === p.id);
              const caps = capabilitiesOf(p);
              const u = usage[p.id];
              const check = u?.check;
              const failedWhy = check && !check.ok ? (check.failure?.message ?? USAGE_SAMPLES.copy.failure['failed']!) : undefined;
              const hasFigures = !!(a && a.windows.length > 0);
              const stampAt = check?.at ?? u?.updatedAt;
              if (caps.usageStyle === 'plan-windows' && !hasFigures && !failedWhy) return null;
              if (caps.usageStyle === 'plan-windows') {
                return (
                  <section key={p.id} data-usage-card={p.id} data-kind="plan" className={hasFigures || failedWhy ? 'flex flex-col gap-3 rounded-xl border border-border bg-card p-4' : 'flex flex-col gap-1 rounded-xl border border-border px-3 py-2'}>
                    <Header a={a} p={p} kind="Claude" busy={busy === p.id || busy === '*'} onCheck={hasFigures || failedWhy ? () => void recheck(p.id) : undefined} />
                    {hasFigures ? (
                      <ul className="flex flex-col gap-3">
                        {a!.windows.some((w) => w.id === 'seven_day' || w.id === 'five_hour') && !a!.windows.some((w) => w.role === 'session') ? <li data-testid="usage-no-five-hour" className="text-sm text-muted-foreground">{USAGE_ABSENT.noFiveHour}</li> : null}
                        {a!.windows.map((w) => <WindowRow key={w.id} w={w} accountId={p.id} samples={samples.data ?? []} now={now} />)}
                      </ul>
                    ) : failedWhy ? <p className="text-sm text-error-foreground" data-testid="usage-failed">{C.cannotRead(failedWhy)}</p> : <p className="text-sm text-muted-foreground">{C.neverRead}</p>}
                    {hasFigures && failedWhy ? <p className="text-xs text-error-foreground" data-testid="usage-failed">{C.failedKept(failedWhy)}</p> : null}
                    {stampAt !== undefined || hasFigures ? (
                      <p className="text-xs text-muted-foreground" data-testid="usage-checked">
                        {stampAt !== undefined ? checkedText(stampAt, now) : C.neverRead}{hasFigures ? ` · ${C.projectionNote}` : ''}
                      </p>
                    ) : null}
                  </section>
                );
              }
              const spend = spendOf(daily.data ?? [], p.id, now, usePrefs.getState().usageCredit[p.id]?.since);
              const metered = caps.usageStyle === 'tokens-cost' && caps.billing === 'per-token';
              return (
                <section key={p.id} data-usage-card={p.id} data-kind={metered ? 'api' : 'other'} className={metered ? 'flex flex-col gap-3 rounded-xl border border-border bg-card p-4' : 'flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1'}>
                  <Header a={a} p={p} kind={a?.cli ?? ''} busy={false} />
                  {metered ? (
                    <>
                      <dl className="grid grid-cols-2 gap-3 text-sm">
                        <div><dt className="text-xs text-muted-foreground">{C.spentToday}</dt><dd className="tabular-nums"><b>{money(spend.today)}</b> {spend.today !== null ? <Tag /> : null}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">{C.spentMonth}</dt><dd className="tabular-nums"><b>{money(spend.month)}</b> {spend.month !== null ? <Tag /> : null}</dd></div>
                      </dl>
                      <Credit p={p} daily={spend} now={now} />
                    </>
                  ) : <AbsentNote cli={a?.cli ?? cliNameOf(p)} style={caps.usageStyle} />}
                </section>
              );
            })}
          </div>
        )}
        <ReaderSwitches />
      </section>
    </div>
  );
}
