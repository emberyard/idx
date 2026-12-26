import { plainMcpRecord } from '@idx/protocol/job-failure';
import { APPROVALS, PHONE_REMOTE, SIDEBAR_COLUMN } from '#config';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { BYPASS_HELD, type HeldCategory } from '@idx/protocol/config-bypass';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import type { ApprovalEntry } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, Card as KitCard, Tooltip } from '../ui';
import { type Choice, type Encoding, Section, SelectRow, SettingRow, SwitchRow, useHostSettings } from './row';

const C = APPROVALS.copy;

/** `approvalTimeoutSec` (a safe request is allowed after N seconds): unset reads as Never. A different thing from answering questions and plans below. */
const TIMEOUT: Encoding<string> = { read: (raw) => String(typeof raw === 'number' ? raw : APPROVALS.timeout.defaultSec), write: (v) => Number(v), default: String(APPROVALS.timeout.defaultSec) };
const TIMEOUT_CHOICES: readonly Choice<string>[] = APPROVALS.timeout.choices.map((s) => ({ value: String(s), label: s === APPROVALS.timeout.never ? C.never : C.timeoutChoice(s) }));
/** `approvalAwayMinutes`: 0 (or unset) = wait for me. */
const AWAY: Encoding<string> = { read: (raw) => String(typeof raw === 'number' ? raw : AWAY_ANSWER.offMinutes), write: (v) => Number(v), default: String(AWAY_ANSWER.offMinutes) };
const whenLabel = (m: number): string => (m <= AWAY_ANSWER.offMinutes ? AWAY_ANSWER.copy.waitChoice : AWAY_ANSWER.copy.afterChoice(m));

/**
 * Settings ▸ Safety: allow a safe request when nobody answers (cautious ones too while away, only with a wait set), and answer an agent's question
 * while the person is away. All off by default; neither rule writes the other.
 */
export function ApprovalRows() {
  const host = useHostSettings();
  const stored = host.data?.approvalAwayMinutes;
  const awayChoices: Choice<string>[] = [{ value: String(AWAY_ANSWER.offMinutes), label: whenLabel(AWAY_ANSWER.offMinutes) }, ...AWAY_ANSWER.unansweredMinutes.map((m) => ({ value: String(m), label: whenLabel(m) }))];
  // A stored value that is not one of the choices (set by hand or by an older build) still shows as itself.
  if (typeof stored === 'number' && stored > AWAY_ANSWER.offMinutes && !awayChoices.some((c) => c.value === String(stored))) awayChoices.push({ value: String(stored), label: whenLabel(stored) });
  const storedSec = host.data?.approvalTimeoutSec;
  const timeoutChoices: Choice<string>[] = [...TIMEOUT_CHOICES];
  if (typeof storedSec === 'number' && storedSec > 0 && !timeoutChoices.some((c) => c.value === String(storedSec))) timeoutChoices.push({ value: String(storedSec), label: C.timeoutChoice(storedSec) });
  return (
    <>
      <SelectRow<string> k="approvalTimeoutSec" more={C.timeoutHelp} enc={TIMEOUT} options={timeoutChoices} />
      <SwitchRow k="approvalCautionWhenAway" more={C.cautionHelp} disabled={!(typeof storedSec === 'number' && storedSec > APPROVALS.timeout.never)} />
      <SelectRow<string> k="approvalAwayMinutes" more={AWAY_ANSWER.copy.minutesHelp} enc={AWAY} options={awayChoices} />
    </>
  );
}

const OUTCOME: Record<ApprovalEntry['outcome'], string> = {
  asked: 'Asked you', held: 'Needs you', 'allowed-away': 'Allowed (you were away)', 'allowed-timeout': 'Allowed (no answer)', 'allowed-bypass': 'Allowed by Run without asking', 'you-allowed': 'You allowed', 'you-denied': 'You denied', 'away-chose': AWAY_ANSWER.copy.diagnostics,
};

/** ticket 2006: never a tool's internal name: an app or server tool reads in words, its path or command kept after them. */
const summaryWords = (e: ApprovalEntry): string => {
  const words = plainMcpRecord(e.tool);
  if (words === null) return e.summary === e.tool ? C.toolWords[e.tool] ?? e.summary : e.summary;
  if (e.summary === e.tool) return words;
  return `${words} ${e.summary.startsWith(`${e.tool} `) ? e.summary.slice(e.tool.length + 1) : e.summary}`;
};

/** Settings ▸ Diagnostics ▸ Approvals: what the judge decided and why, with a one-click override per kind (press again to take it back). */
export function ApprovalsLog() {
  const client = useClient();
  const log = useAsync(() => client.call('approvals.log', {}), [client]);
  const entries = log.data?.entries ?? [];
  const asked = new Set(log.data?.alwaysAsk ?? []);
  const toggle = (ruleId: string, on: boolean) => { void client.call('approvals.alwaysAsk', { ruleId, on }).then(log.retry, () => {}); };
  const empty = log.status === 'ready' && entries.length === 0;
  const list = empty ? <p className="type-meta text-muted-foreground">{C.empty}</p> : (
    <ul>
      {entries.slice(0, APPROVALS.logShown).map((e) => (
        <li key={e.id} data-setting-item={e.id} className="flex flex-col gap-1 border-b border-border/70 py-2 last:border-b-0">
          <div className="flex items-center gap-2">
            <Tooltip bare label={summaryWords(e)}><code className="min-w-0 flex-1 truncate text-xs">{summaryWords(e)}</code></Tooltip>
            <span className="shrink-0 text-xs text-muted-foreground">{C.levelWords[e.level]} · {OUTCOME[e.outcome]}{e.always ? ` (${PHONE_REMOTE.copy.logAlways})` : ''}{e.via === 'phone' ? ` · ${PHONE_REMOTE.copy.logFromPhone}` : e.via === 'sidebar' ? ` · ${SIDEBAR_COLUMN.action.copy.fromSidebar}` : ''}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">{e.reason}</span>
            <Button size="sm" variant="quiet" aria-pressed={asked.has(e.ruleId)} onClick={() => toggle(e.ruleId, !asked.has(e.ruleId))}>
              {asked.has(e.ruleId) ? C.askedAlready : C.alwaysAsk}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
  return <div className="px-4 py-2">{list}</div>;
}

/** The kinds the person said to be asked about every time, each with a way back. Nothing while there are none. */
export function AlwaysAskList() {
  const client = useClient();
  const log = useAsync(() => client.call('approvals.log', {}), [client]);
  const ids = log.data?.alwaysAsk ?? [];
  if (ids.length === 0) return null;
  return (
    <Section name="You said always ask">
      <div data-setting-key="approvalAlwaysAsk">
        {ids.map((ruleId) => (
          <SettingRow key={ruleId} label={log.data?.entries.find((e) => e.ruleId === ruleId)?.reason ?? BYPASS_HELD.categories[ruleId as HeldCategory]?.label ?? ruleId} attrs={{ 'data-always-ask': ruleId }}>
            <Button size="sm" variant="secondary" onClick={() => { void client.call('approvals.alwaysAsk', { ruleId, on: false }).then(log.retry, () => {}); }}>{BYPASS_HELD.copy.remove}</Button>
          </SettingRow>
        ))}
      </div>
    </Section>
  );
}

/**
 * ticket 916: Settings ▸ Diagnostics ▸ What Bypass did: each risky request Bypass ran without asking (newest first): when, which chat, the
 * kinds, the whole command on demand, and how the person was told (phone, email). Kept in memory since the app started.
 */
export function BypassLog() {
  const client = useClient();
  const log = useAsync(() => client.call('approvals.bypassLog', {}), [client]);
  const entries = log.data?.entries ?? [];
  if (log.status === 'ready' && entries.length === 0) return <p data-bypass-log-empty className="text-sm text-muted-foreground">{BYPASS_HELD.copy.logEmpty}</p>;
  return (
    <KitCard padded={false}><ul data-bypass-log>
      {entries.slice(0, APPROVALS.logShown).map((e) => (
        <li key={e.id} data-bypass-log-row className="flex flex-col gap-1 border-b border-border px-4 py-2 last:border-b-0">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{e.kinds.map((k) => BYPASS_HELD.categories[k as HeldCategory]?.label ?? k).join(', ')}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{e.chat ? ` · ${e.project} · ${e.chat}` : ''}</span>
          </div>
          <Tooltip bare label={e.command}><code className="min-w-0 truncate text-xs">{e.command}</code></Tooltip>
          {e.line !== undefined && e.line !== e.command ? <Tooltip bare label={e.line}><code data-bypass-log-line className="min-w-0 truncate text-xs text-muted-foreground">{BYPASS_HELD.copy.logMatched(e.line)}</code></Tooltip> : null}
          <span className="text-xs text-muted-foreground">{e.reasons[0]}{e.told.length > 0 ? ` · ${BYPASS_HELD.copy.logSent(e.told.join(', '))}` : ''}</span>
        </li>
      ))}
    </ul></KitCard>
  );
}

/** Tells the host whether this window is in focus and which chat it shows, so the judge knows when nobody is looking. */
export function FocusReporter() {
  const client = useClient();
  const sessionId = useIdx((s) => selectActiveSessionId(s));
  const [focused, setFocused] = useState(() => typeof document !== 'undefined' && document.hasFocus() && document.visibilityState === 'visible');
  useEffect(() => {
    const update = () => setFocused(document.hasFocus() && document.visibilityState === 'visible');
    window.addEventListener('focus', update); window.addEventListener('blur', update); document.addEventListener('visibilitychange', update);
    return () => { window.removeEventListener('focus', update); window.removeEventListener('blur', update); document.removeEventListener('visibilitychange', update); };
  }, []);
  useEffect(() => {
    let windowId = 'window';
    try { windowId = preload().windowId || windowId; } catch { /* no bridge in tests */ }
    void client.call('approvals.focus', { windowId, focused, sessionId: focused ? sessionId : null }).catch(() => {});
  }, [client, focused, sessionId]);
  return null;
}
