import { APPROVALS, PHONE_REMOTE } from '#config';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { BYPASS_HELD, type HeldCategory } from '@idx/protocol/config-bypass';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import type { ApprovalEntry } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, DropdownMenu, Switch, toast } from '../ui';
import { Row } from './parts';

const C = APPROVALS.copy;
const secLabel = (s: number): string => (s === APPROVALS.timeout.never ? C.never : `${s} s`);

/** Settings ▸ Trust & permissions: how long to wait before the judge answers a safe request, and the away rule. */
export function ApprovalRows() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const sec = settings.data?.approvalTimeoutSec ?? APPROVALS.timeout.defaultSec;
  const caution = settings.data?.approvalCautionWhenAway ?? APPROVALS.cautionWhenAway;
  const stored = settings.data?.approvalAwayMinutes;
  const awayMin = stored ?? AWAY_ANSWER.offMinutes;
  const save = (patch: { approvalAwayMinutes?: number; approvalTimeoutSec?: number; approvalCautionWhenAway?: boolean }) => {
    void client.call('settings.set', patch).then(settings.retry, (e: unknown) => toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  return (
    <>
      <Row label={C.timeoutLabel} description={C.timeoutHelp}>
        <DropdownMenu label={C.timeoutLabel} align="end"
          entries={APPROVALS.timeout.choices.map((s) => ({ kind: 'item' as const, id: String(s), label: s === APPROVALS.timeout.never ? C.never : `Within ${s} s`, checked: s === sec, description: s === APPROVALS.timeout.never ? 'Wait for me' : 'Judge decides', onSelect: () => save({ approvalTimeoutSec: s }) }))}
          trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${C.timeoutLabel}: ${secLabel(sec)}`}>{secLabel(sec)}<ChevronDown /></Button>} />
      </Row>
      <Row label={AWAY_ANSWER.copy.minutesLabel} description={AWAY_ANSWER.copy.minutesHelp}>
        <div className="flex items-center gap-2">
          {awayMin > AWAY_ANSWER.offMinutes ? <Button size="xs" variant="ghost-muted" data-action="reset-away-minutes" onClick={() => save({ approvalAwayMinutes: AWAY_ANSWER.offMinutes })}>{AWAY_ANSWER.copy.reset}</Button> : null}
          <DropdownMenu label={AWAY_ANSWER.copy.minutesLabel} align="end"
            entries={[{ kind: 'item' as const, id: 'off', label: AWAY_ANSWER.copy.waitLabel, checked: awayMin <= AWAY_ANSWER.offMinutes, onSelect: () => save({ approvalAwayMinutes: AWAY_ANSWER.offMinutes }) }, ...AWAY_ANSWER.minuteChoices.map((m) => ({ kind: 'item' as const, id: String(m), label: AWAY_ANSWER.copy.minutesText(m), checked: m === awayMin, onSelect: () => save({ approvalAwayMinutes: m }) }))]}
            trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${AWAY_ANSWER.copy.minutesLabel}: ${awayMin <= AWAY_ANSWER.offMinutes ? AWAY_ANSWER.copy.waitLabel : AWAY_ANSWER.copy.minutesText(awayMin)}`}>{awayMin <= AWAY_ANSWER.offMinutes ? AWAY_ANSWER.copy.waitLabel : AWAY_ANSWER.copy.minutesText(awayMin)}<ChevronDown /></Button>} />
        </div>
      </Row>
      <Row label={C.cautionLabel} description={C.cautionHelp}>
        <Switch aria-label={C.cautionLabel} checked={caution} onChange={(e) => save({ approvalCautionWhenAway: e.target.checked })} />
      </Row>
    </>
  );
}

const OUTCOME: Record<ApprovalEntry['outcome'], string> = {
  asked: 'Asked you', held: 'Waiting for you', 'allowed-away': 'Allowed (you were away)', 'allowed-timeout': 'Allowed (no answer)', 'allowed-bypass': 'Allowed by Bypass', 'you-allowed': 'You allowed', 'you-denied': 'You denied', 'away-chose': AWAY_ANSWER.copy.diagnostics,
};

/** Settings ▸ Diagnostics ▸ Approvals: what the judge decided and why, with a one-click override per kind. */
export function ApprovalsLog() {
  const client = useClient();
  const log = useAsync(() => client.call('approvals.log', {}), [client]);
  const entries = log.data?.entries ?? [];
  const asked = new Set(log.data?.alwaysAsk ?? []);
  const toggle = (ruleId: string, on: boolean) => { void client.call('approvals.alwaysAsk', { ruleId, on }).then(log.retry, () => {}); };
  if (log.status === 'ready' && entries.length === 0) return <p className="text-sm text-muted-foreground">{C.empty}</p>;
  return (
    <ul className="rounded-xl border border-border bg-card">
      {entries.slice(0, APPROVALS.logShown).map((e) => (
        <li key={e.id} className="flex flex-col gap-1 border-b border-border px-4 py-2 last:border-b-0">
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate text-xs" title={e.summary}>{e.summary}</code>
            <span className="shrink-0 text-xs text-muted-foreground">{e.level} · {OUTCOME[e.outcome]}{e.always ? ` (${PHONE_REMOTE.copy.logAlways})` : ''}{e.via === 'phone' ? ` · ${PHONE_REMOTE.copy.logFromPhone}` : ''}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">{e.reason} <span className="font-mono">({e.ruleId})</span></span>
            <Button size="sm" variant="ghost-muted" disabled={asked.has(e.ruleId)} onClick={() => toggle(e.ruleId, true)}>
              {asked.has(e.ruleId) ? C.askedAlready : C.alwaysAsk}
            </Button>
          </div>
        </li>
      ))}
    </ul>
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
    <ul data-bypass-log className="rounded-xl border border-border bg-card">
      {entries.slice(0, APPROVALS.logShown).map((e) => (
        <li key={e.id} data-bypass-log-row className="flex flex-col gap-1 border-b border-border px-4 py-2 last:border-b-0">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{e.kinds.map((k) => BYPASS_HELD.categories[k as HeldCategory]?.label ?? k).join(', ')}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{e.chat ? ` · ${e.project} · ${e.chat}` : ''}</span>
          </div>
          <code className="min-w-0 truncate text-xs" title={e.command}>{e.command}</code>
          <span className="text-xs text-muted-foreground">{e.reasons[0]}{e.told.length > 0 ? ` · ${BYPASS_HELD.copy.logSent(e.told.join(', '))}` : ''}</span>
        </li>
      ))}
    </ul>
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
