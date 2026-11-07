import { ACCOUNTS, AGENT_ACTIVITY } from '#config';
import { Hourglass } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { chip, Popover } from '../chat/ChatStatus';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useIdx, useIdxStore } from '../store/context';
import { limitInputStamp, settleUsage, whenText } from './limit';
import { asOfText, displayUsagePercent, isReached, limitWhy, resetText, useAccountMeta, usageGlance, windowInfo, type UsageTone } from './meta';
import { useAccountCapabilities } from './capabilities';
import { meterTone } from './parts';

const TONE_TEXT: Record<UsageTone, string | undefined> = { ok: undefined, approaching: undefined, reached: 'text-error-foreground' };

/**
 * ticket 198: the account's plan usage at a glance, in the composer's toolbar: "5-hour 88%" (the fullest window), neutral
 * when close (it appearing is the signal, never amber: a usage warning is not about a chat), red when reached; hidden while healthy (ticket 632). Click for every window with its reset time and when the CLI last reported it. The composer no longer mounts it (ticket 754); the sidebar strip is the always-visible number. It shows
 * what the CLI last said (rate_limit_event), never a poll, so it says "as last reported". Quiet for an account with
 * no plan limit (usageStyle other than plan-windows in the capability table) and before the first report.
 */
export function PlanUsageChip({ profileId, model = null, sessionId = null, compact = false }: { profileId: string | null; model?: string | null; sessionId?: string | null; compact?: boolean }) {
  const account = useIdx((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  const { caps } = useAccountCapabilities(profileId ?? undefined);
  const rawUsage = useAccountMeta((s) => (profileId ? s.usage[profileId] : undefined));
  const stamp = useIdx((s) => limitInputStamp(sessionId ? s.messages[sessionId] ?? [] : []));
  const store = useIdxStore();
  const messages = useMemo(() => {
    void stamp;
    return sessionId ? store.getState().messages[sessionId] ?? [] : [];
  }, [stamp, sessionId, store]);
  const usage = useMemo(() => settleUsage(rawUsage, messages), [rawUsage, messages]);
  const now = useNow(AGENT_ACTIVITY.limitTickMs);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  // The capability table decides (ticket 278): only a plan-windows account has a 5-hour / weekly limit to show; Settings says why for the others.
  if (!account || caps.usageStyle !== 'plan-windows') return null;
  const glance = usageGlance(usage, now, model);
  if (!glance || !usage) return null;
  const { top, tone, windows } = glance;
  // ticket 632 (C2): a healthy number earns no room in the toolbar (Chat settings still lists every window); the chip is for "approaching" and "reached".
  if (tone === 'ok') return null;
  const name = windowInfo(top.id, top.resetsAt).short;
  const reached = tone === 'reached';
  const shown = displayUsagePercent(top.percent);
  const text = reached ? `${name} limit reached` : `${name} ${shown ?? 0}%`;
  const warnHint = ACCOUNTS.copy.usageWarnHint(shown, ACCOUNTS.copy.usageHintName[top.id] ?? ACCOUNTS.copy.usageHintFallback, top.resetsAt !== undefined ? whenText(top.resetsAt, now) : null);
  const why = reached ? limitWhy(usage, now, model) : undefined;
  const title = reached ? `${ACCOUNTS.copy.usageReached(name)}${why ? ` ${why}` : ''}` : top.covered ? ACCOUNTS.copy.usageCovered : warnHint;
  return (
    <>
      <button ref={anchor} type="button" data-testid="plan-usage" data-tone={tone} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${ACCOUNTS.copy.usageChipTitle}: ${title}`} title={`${ACCOUNTS.copy.usageChipTitle}: ${title}`}
        onClick={() => setOpen(!open)} className={cn(chip, 'tabular-nums', TONE_TEXT[tone])}>
        <Hourglass aria-hidden />
        {compact && !reached ? <span>{shown ?? 0}%</span> : <span className="truncate">{text}</span>}
      </button>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} label={ACCOUNTS.copy.usageChipTitle}>
        <div className="flex flex-col gap-2 p-2" data-testid="plan-usage-panel">
          <p className="text-sm font-medium text-foreground">{account.label}</p>
          <p role="status" className={cn('text-sm', TONE_TEXT[tone])}>{title}{reached && top.resetsAt === undefined ? ` ${ACCOUNTS.copy.usageReachedNoReset}` : ''}</p>
          <ul className="flex flex-col gap-2">
            {windows.map((w) => {
              const stands = isReached(w, now, model);
              const shownWindow = displayUsagePercent(w.percent);
              const p = shownWindow ?? (stands ? ACCOUNTS.usage.percent : 0);
              const reset = resetText(w.resetsAt, now);
              const label = windowInfo(w.id, w.resetsAt).label;
              return (
                <li key={w.id} data-usage-window={w.id} className="flex flex-col gap-1">
                  <span className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate text-foreground/90">{label}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{shownWindow !== undefined ? `${shownWindow}% used` : stands ? 'Limit reached' : 'Reported'}</span>
                  </span>
                  <span role="meter" aria-label={`${label} usage`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} className="relative h-1 overflow-hidden rounded-full bg-muted">
                    <span className={cn('absolute inset-y-0 left-0 rounded-full', meterTone(p))} style={{ width: `${p}%` }} />
                  </span>
                  {reset ? <span className="text-2xs text-muted-foreground">{ACCOUNTS.copy.usageResets} {reset}</span> : null}
                </li>
              );
            })}
          </ul>
          <p data-testid="plan-usage-asof" className="text-2xs text-muted-foreground">{ACCOUNTS.copy.usageAsOf(asOfText(usage.updatedAt, now))}. {ACCOUNTS.copy.usageAsOfNote}</p>
        </div>
      </Popover>
    </>
  );
}
