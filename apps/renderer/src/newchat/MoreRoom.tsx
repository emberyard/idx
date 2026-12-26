import { ACCOUNT_REFUSED, AGENT_CHOICE_LABEL, LIMIT_VIEW, USAGE_STRIP, WORDS, agentAccountName } from '#config';
import { accountSignedOut, limitBarOf, limitHoverText, limitView } from '@idx/protocol/limit-view';
import { capabilitiesOf } from '../accounts/capabilities';
import type { Profile } from '../host/rpc';
import { accountRefusal, useAccountMeta } from '../accounts/meta';
import { accountTag } from '../accounts/shortName';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { kindInfo } from '../store/profiles';
import { limitTextTone, Tooltip } from '../ui';

/**
 * New chat: one line, only when it says what the model chip does not (ticket 2048). The chip has this account's figure; here stands that the
 * account cannot run (signed out, refused by its agent), or, while it runs low, the other account with the most left. A used-up account has its
 * own line and button above the box (`DraftLimit`). Otherwise nothing is drawn.
 */
export function MoreRoom() {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const status = useAccountMeta((s) => s.status);
  const now = useNow(USAGE_STRIP.tickMs);
  const width = useReadingWidth();
  const chosen = useIdx((s) => s.draft.profileId);
  const own = profiles.find((p) => p.id === chosen);
  if (!own) return null;
  const offered = profiles.filter((p) => !p.off && p.available !== false);
  const nameOf = (p: Profile): string => {
    const agent = kindInfo(p).agent;
    return agentAccountName(agent === 'acp' ? p.label : AGENT_CHOICE_LABEL[agent], accountTag(p, offered) ?? '', ' \u00b7 ');
  };
  const line = (key: string, text: string, tip: string, tone?: 'reached') => (
    <div data-room={key} className={cn('mx-auto w-full px-gutter', width)}>
      <p className={cn('flex min-h-6 px-[calc(var(--spacing)*4.25)] pt-2 type-meta text-muted-foreground', tone && limitTextTone(tone))}>
        <Tooltip label={tip} className="min-w-0"><span className="[overflow-wrap:anywhere]">{text}</span></Tooltip>
      </p>
    </div>
  );
  if (accountSignedOut(status[own.id], usage[own.id])) return line('out', WORDS.limit.notSignedIn(nameOf(own)), status[own.id]?.detail ?? WORDS.limit.afterSignIn);
  const refused = accountRefusal(usage[own.id]);
  if (refused !== undefined) return line('refused', `${nameOf(own)} \u00b7 ${ACCOUNT_REFUSED.short}`, ACCOUNT_REFUSED.hover(nameOf(own), refused), 'reached');
  const tightest = (p: Profile) => {
    if (capabilitiesOf(p).usageStyle !== 'plan-windows' || accountSignedOut(status[p.id], usage[p.id]) || accountRefusal(usage[p.id]) !== undefined) return undefined;
    const w = limitView(usage[p.id], now, { model: '' }).tightest;
    return w ? { p, w, bar: limitBarOf(w) } : undefined;
  };
  const mine = tightest(own);
  if (mine?.bar.state !== 'near') return null;
  // Only an account with more left than this one: the agent's own early warning can come while this one still has the most. An old reading may no
  // longer be true, so it never recommends an account.
  const best = offered.filter((p) => p.id !== own.id).flatMap((p) => tightest(p) ?? []).filter((x) => x.bar.state === 'ok' && !x.w.stale && (x.bar.left ?? 0) > (mine.bar.left ?? 0))
    .sort((a, b) => (b.bar.left ?? 0) - (a.bar.left ?? 0))[0];
  return best ? line('more', WORDS.limit.moreRoom(nameOf(best.p), LIMIT_VIEW.copy.named(best.w.short, best.bar.figure)), limitHoverText(best.w, now)) : null;
}
