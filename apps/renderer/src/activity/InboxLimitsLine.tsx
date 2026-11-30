import { limitPercentText, limitUsed } from '@idx/protocol/limit-view';
import { LIMIT_VIEW, USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { CircleAlert, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { stripAccounts } from '../usage/stripModel';
import { clockText, worstHeadline } from './limitsModel';
import { Button, limitTextTone } from '../ui';
import { cn } from '../lib/cn';

const L = USAGE_ACTIVITY.page.copy.limits;

/**
 * ticket 1165 (wave 4): the one line the Inbox shows, at its right, only while an account's headline limit is at the warn line (80%) or over:
 * "Near limit · Claude Max · weekly 91% · resets Thu 09:00", or "Limit reached" in the failure colour. Click opens Activity. Nothing otherwise.
 */
export function InboxLimitsLine({ inline = false }: { /** ticket 1259 (pages): drawn in the Inbox header, at the title's right, instead of a strip above the page. */ inline?: boolean } = {}) {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const now = useNow(USAGE_PAGE.tickMs);
  const worst = useMemo(() => worstHeadline(stripAccounts(profiles, usage, details, now)), [profiles, usage, details, now]);
  if (!worst) return null;
  const { account, window: w, state } = worst;
  const reached = state === 'reached';
  const parts = [account.label, `${w.short.toLowerCase()}${w.percent !== undefined ? ` ${limitPercentText(limitUsed(w.percent))}` : ''}`, w.resetsAt === undefined ? L.resetsUnknown : `resets ${clockText(w.resetsAt, now)}`];
  const button = (
      <Button variant="quiet" size="sm" data-testid="inbox-limits-line" data-state={state} onClick={() => actions.openActivity()} className="max-w-full gap-2 tabular-nums">
        {reached ? <CircleAlert aria-hidden className={cn('size-icon-sm shrink-0', limitTextTone(state))} /> : <TriangleAlert aria-hidden className={cn('size-icon-sm shrink-0', limitTextTone(state))} />}
        <span className={cn('shrink-0 font-medium', limitTextTone(state))}>{reached ? LIMIT_VIEW.copy.reached : LIMIT_VIEW.copy.low}</span>
        <span className="truncate">{parts.join(' · ')}</span>
      </Button>
  );
  return inline ? button : <div className="flex justify-end px-page-gutter pt-3">{button}</div>;
}
