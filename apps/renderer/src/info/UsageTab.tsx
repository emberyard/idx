import { agentAccountName, CHAT_INFO, LIMITS_TABLE, USAGE_STRIP, type AgentChoice } from '#config';
import { useMessageFacts } from '../chat/useMessageFacts';
import { useMemo, useState } from 'react';
import { accountTag, agentNameOf } from '../accounts/shortName';
import { planOf, useAccountMeta } from '../accounts/meta';
import { ContinueWithAccount } from '../accounts/ContinueWithAccount';
import { capabilitiesOf } from '../accounts/capabilities';
import { chatTotals } from '../chat/chatTotals';
import { latestUsage, useMetered } from '../chat/usage';
import { latestLimit } from '../chat/timeline';
import type { Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatTokens, formatUsd } from '../lib/format';
import { useNow } from '../lib/useNow';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { limitBarOf, limitHoverText, limitView } from '@idx/protocol/limit-view';
import { limitsGroups, limitsUseFirst, type LimitsAccount, type LimitsAccountInput, type LimitsWindowRow } from '@idx/protocol/limit-table';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { kindInfo } from '../store/profiles';
import { Button, LimitRow, limitTextTone, Tooltip, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { Note, limitIsReached, useChatCli } from './shared';

const LABEL = 'type-caption text-muted-foreground';

/** The provider mark of an account or group: the one CLI mark in its own colours (an ACP agent keeps its two letters). */
function AccountMark({ profile }: { profile: Profile }) {
  const agent = kindInfo(profile).agent;
  if (agent === 'acp') return <span aria-hidden className="inline-grid size-icon-sm shrink-0 place-items-center type-caption">{(profile.config?.acpMark || 'Aa').slice(0, 2)}</span>;
  const choice = brandIconForAccountKind(profile.kind ?? profile.provider) as AgentChoice | null;
  return choice ? <CliMark agent={choice} always surface="panel" bare /> : <span aria-hidden className="size-icon-sm shrink-0" />;
}

/** This chat's own usage: tokens read and written, replies and cost, as the CLI reported them per reply. A cost on a plan says what it is. Never 0 for "not reported". */
function ChatUsage({ sessionId, cliName }: { sessionId: string; cliName: string }) {
  const now = useNow(0);
  const messages = useMessageFacts(sessionId);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const totals = useMemo(() => chatTotals(messages, now, kind), [messages, now, kind]);
  const metered = useMetered(sessionId);
  const T = CHAT_INFO.usage;
  if (totals.turns === 0) return <Note>{T.none}</Note>;
  const known = totals.reported || totals.estimated;
  const cost = known ? `${formatUsd(totals.costUsd)}${metered && totals.estimated && !totals.reported ? ` (${T.estimate})` : ''}` : CHAT_INFO.usageTab.notReported;
  const rows: [string, string, string?][] = [
    [T.input, formatTokens(totals.inputTokens), T.inputHelp],
    [T.output, formatTokens(totals.outputTokens), T.outputHelp],
    [T.replies, String(totals.turns)],
    [T.cost, cost],
  ];
  return (
    <div className="flex flex-col">
      <dl data-testid="info-usage" aria-label={`${T.title} (${cliName})`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm tabular-nums">
        {rows.map(([k, v, help]) => <div key={k} className="contents"><dt className="flex h-7 items-center text-muted-foreground">{help ? <Tooltip label={help}><span aria-description={help}>{k}</span></Tooltip> : k}</dt><dd data-usage-value={k} className="flex h-7 items-center justify-end text-foreground">{v}</dd></div>)}
      </dl>
      {known && !metered ? <p data-usage-plan-note className="type-meta text-muted-foreground">{CHAT_INFO.usageTab.planEstimate}</p> : null}
    </div>
  );
}

/**
 * The limits of this chat's account first (every window of it visible, each bar filling with what is USED), then ONE "Show all" link for the
 * other accounts. Every figure comes from the one limit view, so the rows, the bars and the message-box figure cannot disagree.
 */
function Limits({ sessionId }: { sessionId: string }) {
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId);
  const chatModel = useIdx((s) => latestUsage(s.messages[sessionId] ?? [])?.model ?? s.sessions[sessionId]?.model ?? null);
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_STRIP.tickMs);
  const [others, setOthers] = useState(false);
  // A notice from the agent with no reading behind it (an agent that reports no figures) still says the limit is near.
  const near = useIdx((s) => latestLimit(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const nearNotice = near !== null && near.tone !== 'info' && !limitIsReached(near) && (near.resetsAt === undefined || near.resetsAt > now) ? near.title : null;
  // Every connected account is listed. One that is switched off, or whose agent is not on this Mac, is skipped unless it still holds a reading.
  const inputs = useMemo(() => profiles.filter((p) => p.off !== true && (p.available !== false || usage[p.id] !== undefined)).map((p): LimitsAccountInput => {
    const planWindows = capabilitiesOf(p).usageStyle === 'plan-windows';
    const agentName = agentNameOf(p);
    const tag = accountTag(p, profiles) ?? agentName;
    return { id: p.id, name: tag, fullName: tag !== agentName ? agentAccountName(agentName, tag, ' · ') : agentName, agent: kindInfo(p).agent, agentName, plan: planOf(details[p.id]),
      perUse: capabilitiesOf(p).billing === 'per-token',
      view: planWindows ? limitView(usage[p.id], now, p.id === profileId ? { model: chatModel } : {}) : undefined };
  }), [profiles, usage, details, now, profileId, chatModel]);
  const groups = useMemo(() => limitsGroups(inputs, profileId, now), [inputs, profileId, now]);
  const useFirst = useMemo(() => limitsUseFirst(groups), [groups]);
  const ownProfile = profiles.find((p) => p.id === profileId);
  const ownAccount = groups.flatMap((g) => g.accounts).find((a) => a.own);
  const noticeLine = nearNotice && (ownAccount?.windows.length ?? 0) === 0 ? nearNotice.replace(/ · \d+% (used|left)\.?$/, '').replace(/[.!?]?$/, '.') : null;
  const otherCount = groups.reduce((n, g) => n + g.accounts.filter((a) => !a.own).length, 0);
  const U = CHAT_INFO.usageTab;
  const T = LIMITS_TABLE.copy;
  if (groups.length === 0 && !noticeLine) return null;
  // Offered only where it helps: on the chat's own account when its tightest window is low or used up (and the reading is fresh); one wording.
  const ownTight = inputs.find((i) => i.id === profileId)?.view?.tightest;
  const ownLow = ownTight !== undefined && !ownTight.stale && (ownTight.reached || ownTight.state === 'near' || ownTight.state === 'reached');
  const windowRow = (a: LimitsAccount, r: LimitsWindowRow) => {
    const w = r.window;
    const bar = limitBarOf(w);
    const low = bar.state === 'near' || undefined;
    return (
      <li key={w.id} data-limits-window-row={w.id} data-use-first={r.useFirst || undefined} className="flex min-w-0 flex-col gap-0.5">
        <LimitRow className="type-caption font-normal" label={`${a.fullName} ${w.name}`} bar={bar} hover={limitHoverText(w, now)} name={<span className="text-muted-foreground">{w.name}</span>}
          meta={[r.resetIn ? T.resetsIn(r.resetIn) : null, w.age ?? null].filter(Boolean).join(' · ') || undefined}
          attrs={{ figure: { 'data-limit-value': true, 'data-low': low }, meter: { 'data-limit-bar': true }, meta: { 'data-limit-window': true } }} />
        {r.useFirst ? <span data-limit-use-before className="type-caption font-medium text-foreground">{T.useBefore}</span> : null}
      </li>
    );
  };
  const account = (a: LimitsAccount) => (
    <div key={a.id} data-limits-account={a.id} data-active={a.own || undefined} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-baseline gap-2 type-meta">
        <Truncate text={a.name} full={a.fullName} className="min-w-0 font-medium text-foreground" />
        {a.plan ? <span data-limits-plan className="shrink-0 text-muted-foreground">{a.plan}</span> : null}
        {a.own ? <span data-limits-own className="ml-auto shrink-0 text-subtle-foreground">{T.thisChat}</span> : null}
        {a.note ? <span data-limits-note className="ml-auto shrink-0 text-subtle-foreground">{a.note}</span> : null}
      </div>
      {a.windows.length > 0 ? <ul className="flex flex-col gap-2.5 pl-3">{a.windows.map((r) => windowRow(a, r))}</ul> : null}
      {a.own && ownProfile && ownLow ? <p data-limit-switch className="type-caption font-normal"><ContinueWithAccount sessionId={sessionId} label={CHAT_INFO.limits.switchAccount} link /></p> : null}
    </div>
  );
  return (
    <section aria-label={CHAT_INFO.sections.limits} data-info-limits className="flex flex-col gap-3">
      <div role="heading" aria-level={3} className={LABEL}>{ownAccount ? U.limitsHead(ownAccount.fullName) : CHAT_INFO.sections.limits}</div>
      {noticeLine ? <p data-limit-near className={cn('type-caption font-normal', limitTextTone('near'))}>{noticeLine}</p> : null}
      {ownAccount ? account(ownAccount) : <Note>{U.noLimits}</Note>}
      {otherCount > 0 ? (
        <>
          {others ? (
            <div data-limits-others className="flex flex-col gap-4">
              {useFirst.length > 0 ? (
                <div data-limits-use-first className="flex flex-col gap-1">
                  <div role="heading" aria-level={4} className={LABEL}>{T.useFirstTitle}</div>
                  <ul className="flex flex-col gap-1 type-meta text-foreground">
                    {useFirst.map((u) => <li key={`${u.accountId}-${u.window}`} data-use-first-item={u.accountId} className="[overflow-wrap:anywhere]">{T.useFirstLine(u.account, u.window, u.left, u.resetIn)}</li>)}
                  </ul>
                </div>
              ) : null}
              {groups.map((g) => {
                const rest = g.accounts.filter((a) => !a.own);
                if (rest.length === 0) return null;
                const mark = profiles.find((p) => p.id === g.accounts[0]!.id);
                return (
                  <div key={g.agent} role="group" aria-label={g.name} data-limits-group={g.agent} className="flex flex-col gap-2.5">
                    <div role="heading" aria-level={4} className={cn('flex min-w-0 items-center gap-2', LABEL)}>
                      {mark ? <AccountMark profile={mark} /> : null}
                      <Truncate text={g.name} className="min-w-0" />
                    </div>
                    {rest.map(account)}
                  </div>
                );
              })}
            </div>
          ) : null}
          <div><Button size="sm" variant="quiet" data-limits-show-all aria-expanded={others} onClick={() => setOthers((o) => !o)}>{others ? U.hideOthers : U.otherAccounts(otherCount)}</Button></div>
        </>
      ) : null}
    </section>
  );
}

/** ticket 2006: nothing for the Usage tab to show: no reply, and no limit reading or notice for the chat's account. */
export function useUsageEmpty(sessionId: string): boolean {
  const messages = useMessageFacts(sessionId);
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId);
  const read = useAccountMeta((s) => (profileId ? s.usage[profileId] !== undefined : false));
  const notice = useIdx((s) => latestLimit(s.messages[sessionId] ?? EMPTY_MESSAGES) !== null);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  return !read && !notice && chatTotals(messages, 0, kind).turns === 0;
}

export function UsageTab({ sessionId }: { sessionId: string }) {
  const { name } = useChatCli(sessionId);
  return (
    <div className="flex flex-col gap-4">
      <section aria-label={CHAT_INFO.sections.usage} className="flex flex-col gap-1">
        <div role="heading" aria-level={3} className={LABEL}>{CHAT_INFO.usageTab.thisChat}</div>
        <ChatUsage sessionId={sessionId} cliName={name} />
      </section>
      <Limits sessionId={sessionId} />
    </div>
  );
}
