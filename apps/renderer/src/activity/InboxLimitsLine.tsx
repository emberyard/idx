import { HOME_PAGE } from '@idx/protocol/config-home';
import { limitUsed } from '@idx/protocol/limit-view';
import { LIMIT_VIEW, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { useMemo } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { stripAccounts } from '../usage/stripModel';
import { clockText, worstHeadline } from './limitsModel';
import { Button, limitDotTone, limitTextTone } from '../ui';
import { cn } from '../lib/cn';

const L = USAGE_ACTIVITY.page.copy.limits;
const HOME = HOME_PAGE.copy.list;

/**
 * ticket 1602: the one quiet line Home shows under its title, only while an account's headline limit is at the warn line (80%) or over:
 * an amber dot and "Account A 82% used this week · resets Fri 03:30". Used, never left. A reached limit is the same line in the failure colour.
 * Click opens Activity. Nothing otherwise.
 */
export function InboxLimitsLine() {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_PAGE.tickMs);
  const worst = useMemo(() => worstHeadline(stripAccounts(profiles, usage, details, now)), [profiles, usage, details, now]);
  if (!worst) return null;
  const { account, window: w, state } = worst;
  const reached = state === 'reached';
  const used = limitUsed(w.percent);
  const week = /week|seven|weekly/i.test(`${w.short} ${w.role ?? ''}`);
  const text = HOME.limitLine(account.label, used === undefined ? LIMIT_VIEW.copy.notReported : `${used}%`, week ? HOME.limitWindowWeek : HOME.limitWindowOther(w.short.toLowerCase()),
    w.resetsAt === undefined ? L.resetsUnknown : `resets ${clockText(w.resetsAt, now)}`);
  return (
    <Button look="text" variant="quiet" size="sm" data-testid="inbox-limits-line" data-state={state} onClick={() => actions.openActivity()} className="-ml-2 max-w-full self-start gap-2 tabular-nums">
      <span aria-hidden data-testid="home-limit-dot" className={cn('size-1.5 shrink-0 rounded-full', limitDotTone(state))} />
      <span className={cn('truncate', limitTextTone(state))}>{text}</span>
    </Button>
  );
}
