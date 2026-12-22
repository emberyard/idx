import { ACCOUNT_REFUSED, AGENT_CHOICE_LABEL, CONTEXT_MAP, USAGE_STRIP } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { limitBar, limitView } from '@idx/protocol/limit-view';
import { limitResetDate, limitTimeLeft } from '@idx/protocol/limit-table';
import { memo, useMemo, useRef, useState } from 'react';
import { useChatLimit } from '../../accounts/limit';
import { capabilitiesOf } from '../../accounts/capabilities';
import { accountRefusal, useAccountMeta } from '../../accounts/meta';
import { agentNameOf } from '../../accounts/shortName';
import { chatCli as featureCliOf } from '../../chat/cliFeatures';
import { latestContext } from '../../chat/timeline';
import { cn } from '../../lib/cn';
import { useNow } from '../../lib/useNow';
import { useIdx } from '../../store/context';
import { EMPTY_MESSAGES } from '../../store/store';
import { chatCli, isAntigravityAgent } from '../../store/profiles';
import { Button, LimitMeter, limitTextTone, Popover, Tooltip } from '../../ui';
import { useLimitChip } from '../../usage/useLimitChip';
import { ContextRing } from '../ContextRing';
import { accountReaches, chatsForReach } from '../switcher/switcherModel';
import { meterFigure, stripFigures, type Figure } from './figureModel';

/**
 * ticket 1707: the figures in the folder row above the box (context used, plan left and its reset, the week), read from the data the app
 * already holds: the chat's own context reading, the account's plan windows and the chat's own limit notice. Nothing is estimated; a
 * figure the harness does not report says so, dimmed.
 */
const F = COMPOSER_PICKERS.figures;

export function useStripFigures(sessionId: string | null): Figure[] {
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const agy = isAntigravityAgent(profile);
  const cliName = profile ? agentNameOf(profile) : agy ? AGENT_CHOICE_LABEL.antigravity : AGENT_CHOICE_LABEL[cli];
  const contextPct = useIdx((s) => {
    if (!sessionId) return null;
    const ctx = latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES);
    return ctx && ctx.maxTokens > 0 ? ctx.percentage : null;
  });
  const featureCli = featureCliOf(session?.kind ?? profile?.provider, agy);
  const contextReports = featureCli !== null && CONTEXT_MAP.cli[featureCli].level !== 'none';
  const model = session?.model ?? null;
  const plan = useLimitChip(profile, null); // the account as a whole (as its Account picker row reads it); a one-model cap is not the plan
  const { now: limitNow } = useChatLimit(sessionId);
  const usage = useAccountMeta((s) => (profile ? s.usage[profile.id] : undefined));
  // The account's own reach, as its row in the Account picker reads it: a one-model cap (Fable used up) is not the account at its limit.
  const allUsage = useAccountMeta((s) => s.usage);
  const sessionsAll = useIdx((s) => s.sessions);
  const messagesAll = useIdx((s) => s.messages);
  const reach = useMemo(() => (profile ? accountReaches([profile], allUsage, chatsForReach(sessionsAll, messagesAll), limitNow, sessionId)[profile.id] ?? null : null), [profile, allUsage, sessionsAll, messagesAll, limitNow, sessionId]);
  const now = useNow(usage ? USAGE_STRIP.tickMs : 0);
  const perToken = profile ? capabilitiesOf(profile).billing === 'per-token' && capabilitiesOf(profile).usageStyle !== 'plan-windows' : false;
  const week = useMemo(() => {
    if (!profile || capabilitiesOf(profile).usageStyle !== 'plan-windows') return undefined;
    const w = limitView(usage, now, { model }).windows.find((x) => x.role === 'weekly' && x.model === undefined && x.used !== undefined);
    if (!w || w.used === undefined) return undefined;
    return { id: w.id, short: w.short, left: w.left ?? 0, resetIn: limitTimeLeft(w.resetsAt, now), resetDate: limitResetDate(w.resetsAt, now) };
  }, [profile, usage, now, model]);
  const refusal = accountRefusal(usage);
  const refusedHover = refusal !== undefined && profile ? ACCOUNT_REFUSED.hover(profile.label, refusal) : undefined;
  return useMemo(() => stripFigures({
    cliName, refused: refusedHover !== undefined ? { short: ACCOUNT_REFUSED.short, hover: refusedHover } : undefined, contextPct, contextReports, started: sessionId !== null, perToken, week,
    plan: plan ? { left: plan.left, resetIn: plan.resetIn, resetDate: plan.resetDate, windowShort: plan.windowShort, windowId: plan.windowId, low: plan.low, reached: plan.reached } : undefined,
    reached: reach !== null, reachedReset: reach?.resetsAt !== undefined ? limitTimeLeft(reach.resetsAt, limitNow) : undefined,
  }), [cliName, refusedHover, contextPct, contextReports, sessionId, perToken, week, plan, reach, limitNow]);
}

const toneText = (f: Figure): string => (f.tone === 'unknown' ? 'text-subtle-foreground' : f.tone === 'reached' ? limitTextTone('reached') : f.tone === 'near' ? limitTextTone('near') : 'text-muted-foreground');

function PlainFigure({ f, short }: { f: Figure; short: boolean }) {
  return (
    <Tooltip label={f.hover}>
      <span tabIndex={0} data-figure={f.id} data-known={f.known || undefined} data-tone={f.tone} aria-label={f.hover}
        className={cn('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap tabular-nums focus-ring rounded-sm', toneText(f))}>
        {f.id === 'plan' && f.used !== undefined ? <LimitMeter bar={limitBar({ percent: f.used, reached: f.tone === 'reached' })} label={f.hover} className="w-6" /> : null}
        {short ? f.short : f.text}
      </span>
    </Tooltip>
  );
}

/** The figures, wide (words) or short (numbers; the hover keeps the words). The context figure is the ring: a click opens its breakdown. */
export const StripFigures = memo(function StripFigures({ sessionId, short }: { sessionId: string | null; short: boolean }) {
  const all = useStripFigures(sessionId);
  // Short form: a figure with no value would be a bare word ("Context", "Plan", "Week") that reads like a broken label, so it waits until there is a figure (the wide form and the card say why it has none).
  const list = short ? all.filter((f) => f.known) : all;
  if (list.length === 0) return null;
  return (
    <span role="group" aria-label={F.label} data-strip-figures data-short={short || undefined} className="ml-auto flex min-w-0 shrink-0 items-center gap-4">
      {list.map((f) => (f.id === 'context'
        ? <span key={f.id} data-figure="context" data-known={f.known || undefined} data-tone={f.tone} className="inline-flex shrink-0"><ContextRing sessionId={sessionId} text={short ? f.short : f.text} short={short} /></span>
        : <PlainFigure key={f.id} f={f} short={short} />))}
    </span>
  );
});

/** Narrow: the figures merge into one meter (plan left and reset); a click opens a small card with all three. */
export const FiguresMeter = memo(function FiguresMeter({ sessionId }: { sessionId: string | null }) {
  const list = useStripFigures(sessionId);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const head = meterFigure(list);
  if (!head) return null;
  const summary = list.map((f) => f.hover).join('; ');
  return (
    <>
      <Tooltip label={summary}>
        <Button look="text" ref={anchor} variant="ghost" size="sm" data-figures-meter data-tone={head.tone} aria-haspopup="dialog" aria-expanded={open} aria-label={F.meterAria(summary)} onClick={() => setOpen((o) => !o)}
          className={cn('ml-auto shrink-0 gap-1.5 border-0 tabular-nums shadow-none', toneText(head))}>
          {head.used !== undefined ? <LimitMeter variant="ring" bar={limitBar({ percent: head.used, reached: head.tone === 'reached' })} label={head.hover} /> : null}
          {head.short}
        </Button>
      </Tooltip>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} label={F.label} side="top" align="end" className="p-0">
        <dl data-figures-card className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1.5 px-3 py-2.5 type-meta">
          {list.map((f) => (
            <div key={f.id} data-card-figure={f.id} data-known={f.known || undefined} className="contents">
              <dt className="text-muted-foreground">{F.cardRows[f.id]}</dt>
              <dd className={cn('text-right tabular-nums', f.known ? 'text-foreground' : 'text-subtle-foreground')}>{f.card}</dd>
            </div>
          ))}
        </dl>
      </Popover>
    </>
  );
});

/** ticket 1877 (prototype): in the small box a figure shows only when it is near or at its limit. */
export function NearFigures({ sessionId }: { sessionId: string }) {
  const near = useStripFigures(sessionId).filter((f) => f.tone === 'near' || f.tone === 'reached');
  return near.length > 0 ? <span data-near-figures className="flex shrink-0 items-center gap-3 type-meta">{near.map((f) => <PlainFigure key={f.id} f={f} short={false} />)}</span> : null;
}
