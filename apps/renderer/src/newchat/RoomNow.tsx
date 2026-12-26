import { ACCOUNT_REFUSED, AGENT_CHOICE_LABEL, LIMIT_VIEW, USAGE_STRIP, WORDS, agentAccountName } from '#config';
import { accountSignedOut, limitBarOf, limitHoverText, limitView, type LimitState, type LimitWindowView } from '@idx/protocol/limit-view';
import { capabilitiesOf } from '../accounts/capabilities';
import type { Profile } from '../host/rpc';
import { accountRefusal, useAccountMeta } from '../accounts/meta';
import { accountTag } from '../accounts/shortName';
import { AccountMark } from '../composer/switcher/AccountChip';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { kindInfo } from '../store/profiles';
import { limitTextTone, Tooltip } from '../ui';

interface Room { p: Profile; name: string; out: boolean; refused: string | undefined; tight: LimitWindowView | undefined; left: number | undefined; state: LimitState; detail: string | undefined }

/**
 * New chat: what is left on each account before a word is typed. Only what an agent reported: a signed-out account says so, the chat's own
 * account with no reading says "Limit not reported", and accounts without plan limits (pay per use, local) are left out. A refused
 * account says so, a reached limit reads as on every other surface, and an old reading carries its age.
 */
export function RoomNow() {
  const profiles = useIdx((s) => s.profiles);
  const usage = useAccountMeta((s) => s.usage);
  const status = useAccountMeta((s) => s.status);
  const now = useNow(USAGE_STRIP.tickMs);
  const width = useReadingWidth();
  const chosen = useIdx((s) => s.draft.profileId);
  const offered = profiles.filter((p) => !p.off && p.available !== false);
  const rows = offered.flatMap((p): Room[] => {
    const agent = kindInfo(p).agent;
    const name = agentAccountName(agent === 'acp' ? p.label : AGENT_CHOICE_LABEL[agent], accountTag(p, offered) ?? '', ' \u00b7 ');
    const row: Room = { p, name, out: false, refused: undefined, tight: undefined, left: undefined, state: 'unknown', detail: undefined };
    if (accountSignedOut(status[p.id], usage[p.id])) return [{ ...row, out: true, detail: status[p.id]?.detail }];
    if (capabilitiesOf(p).usageStyle !== 'plan-windows') return [];
    const refused = accountRefusal(usage[p.id]);
    if (refused !== undefined) return [{ ...row, refused }];
    const tight = limitView(usage[p.id], now, { model: '' }).tightest;
    const bar = tight ? limitBarOf(tight) : undefined;
    // No reading is said only for the account this chat will use; a line per silent account would bury the ones that reported.
    if (bar?.left === undefined && p.id !== chosen) return [];
    return [{ ...row, tight, left: bar?.left, state: bar?.state ?? 'unknown' }];
  });
  if (rows.length === 0) return null;
  return (
    <div data-room className={cn('mx-auto w-full px-gutter', width)}>
      <ul aria-label={WORDS.limit.roomNow} className="mt-[calc(var(--spacing)*0.75)] flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-separator px-[calc(var(--spacing)*4.25)] pt-3 type-meta text-muted-foreground">
        <li aria-hidden className="text-subtle-foreground">{WORDS.limit.roomNow}</li>
        {rows.map((r) => {
          const tone = r.refused !== undefined || r.state === 'reached' ? 'reached' : r.state === 'near' ? 'near' : undefined;
          const window = r.tight?.name.replace(/^This /, 'this ');
          return (
            <li key={r.p.id} data-room-row={r.p.id} data-low={tone !== undefined || undefined} className={cn('inline-flex min-h-6 min-w-0 items-center gap-1.5', tone && limitTextTone(tone))}>
              <AccountMark profile={r.p} className="size-icon-status [&_svg]:size-icon-status" />
              {r.out ? <Tooltip label={r.detail ?? WORDS.limit.afterSignIn} className="min-w-0"><span className="truncate">{WORDS.limit.notSignedIn(r.name)}</span></Tooltip>
                : r.refused !== undefined ? <Tooltip label={ACCOUNT_REFUSED.hover(r.name, r.refused)} className="min-w-0"><span className="truncate">{`${r.name} \u00b7 ${ACCOUNT_REFUSED.short}`}</span></Tooltip>
                : r.left === undefined || !r.tight ? <span className="truncate">{`${r.name} \u00b7 ${WORDS.limit.notReported}`}</span>
                : (
                  <Tooltip label={limitHoverText(r.tight, now)} className="min-w-0">
                    <span className="truncate">
                      {r.name} <b className={cn('font-semibold', !tone && 'text-foreground')}>{r.tight.reached ? LIMIT_VIEW.copy.reached : `${r.left}%`}</b> {r.tight.reached ? `\u00b7 ${window}` : WORDS.limit.roomLeft(window!)}{r.tight.age ? ` \u00b7 ${r.tight.age}` : ''}
                    </span>
                  </Tooltip>
                )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
