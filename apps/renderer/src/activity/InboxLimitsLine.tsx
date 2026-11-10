import { USAGE_ACTIVITY, USAGE_PAGE } from '#config';
import { CircleAlert, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { stripAccounts } from '../usage/stripModel';
import { clockText, worstHeadline } from './limitsModel';

const L = USAGE_ACTIVITY.page.copy.limits;

/**
 * ticket 1165 (wave 4): the one line the Inbox shows, at its right, only while an account's headline limit is at the warn line (80%) or over:
 * "Near limit · Claude Max · weekly 91% · resets Thu 09:00", or "Limit reached" in the failure colour. Click opens Activity. Nothing otherwise.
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
  const parts = [account.label, `${w.short.toLowerCase()}${w.percent !== undefined ? ` ${w.percent}%` : ''}`, w.resetsAt === undefined ? L.resetsUnknown : `resets ${clockText(w.resetsAt, now)}`];
  return (
    <div className="flex justify-end px-page-gutter pt-3">
      <button type="button" data-testid="inbox-limits-line" data-state={state} onClick={() => actions.openActivity()}
        className="inline-flex max-w-full items-center gap-2 rounded-md px-2 py-1 type-meta text-muted-foreground tabular-nums state-fill hover:text-foreground focus-ring">
        {reached ? <CircleAlert aria-hidden className="size-icon-sm shrink-0 text-danger" /> : <TriangleAlert aria-hidden className="size-icon-sm shrink-0 text-attn" />}
        <span className={reached ? 'shrink-0 font-medium text-danger-text' : 'shrink-0 font-medium text-attn-text'}>{reached ? L.reached : L.near}</span>
        <span className="truncate">{parts.join(' · ')}</span>
      </button>
    </div>
  );
}
