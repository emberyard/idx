import { ALL_CHATS, RENDERER } from '#config';
import { ListFilter, Pin } from 'lucide-react';
import { type ReactNode, useEffect, useMemo } from 'react';
import { hintSwitch } from '../keys/hints';
import { useNow } from '../lib/useNow';
import { chatAttention, rollupOf } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { byActivity, focusedProjectId, isQuickChat, isUnread, projectLabel, selectActiveSessionId } from '../store/selectors';
import { useMergedChats } from './autoPark';
import { useMergedPrs, useSettledIds } from './settled';
import { pinnedChatIds } from './pinned';
import { Button, IconButton, Tooltip } from '../ui';
import { FoldChevron } from '../ui/Fold';
import { ICON_SLOT } from './geometry';
import { useSidebarFold } from './layout';
import { SectionRollup } from './RollupMark';
import { SessionRow } from './SessionRow';
import { useStableOrder } from './stableOrder';
import { useWaitingIds } from './waitingOnce';

/** The header of a sidebar group: fold chevron, label, count, and (folded) the roll-up of what is inside; actions sit at the right. Remembered per id. */
export function GroupHead({ label, count, open, onToggle, icon, rollup, actions, testId }: {
  label: string; count?: number | undefined; open: boolean; onToggle(): void; icon?: ReactNode; rollup?: ReactNode; actions?: ReactNode; testId?: string;
}) {
  return (
    <div className="group/head relative flex h-control-sm items-center gap-1" data-group-head={testId}>
      <Tooltip label={ALL_CHATS.copy.foldHint} className="flex min-w-0 flex-1">
        <Button variant="quiet" size="sm" aria-expanded={open} onClick={onToggle} data-testid={testId ? `${testId}-fold` : undefined}
          className="min-w-0 flex-1 justify-start gap-2 pl-2 text-sidebar-subtle-foreground hover:text-sidebar-foreground">
          <span className={ICON_SLOT}>{icon ? <><span className="group-hover/head:hidden group-focus-within/head:hidden">{icon}</span><span className="hidden group-hover/head:inline-flex group-focus-within/head:inline-flex"><FoldChevron open={open} /></span></> : <FoldChevron open={open} />}</span>
          <span className="min-w-0 truncate group-label">{label}</span>
          {count !== undefined ? <span className="tabular-nums text-sidebar-muted-foreground" data-group-count={count}>{count}</span> : null}
          {open ? null : rollup}
        </Button>
      </Tooltip>
      {actions ? <span className="flex shrink-0 items-center gap-0.5 pr-1 opacity-0 transition-quick group-hover/head:opacity-100 group-focus-within/head:opacity-100">{actions}</span> : null}
    </div>
  );
}

export function PinnedSection() {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const fold = useSidebarFold('pinned');
  const waiting = useWaitingIds();
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const only = useIdx(focusedProjectId);
  const attention = useIdx((s) => s.attention);
  const wanted = useMemo(() => pinnedChatIds({ sessions, projects, pendingArchive }, waiting, openId, only),
    [sessions, projects, pendingArchive, waiting, openId, only]);
  // Newest activity first, but never moved under the pointer (the new order lands once it leaves the sidebar). Pin / Unpin shows at once.
  const ids = useStableOrder(wanted, '', { newOnTop: true });
  const shown = ids.filter((id) => wanted.includes(id));
  const rollup = useMemo(() => rollupOf(shown.map((id) => chatAttention({ session: sessions[id] ?? { status: 'idle' }, unread: isUnread({ attention }, id), parked: false }))), [shown.join('\n'), sessions, attention]); // eslint-disable-line react-hooks/exhaustive-deps
  if (shown.length === 0) return null;
  return (
    <section aria-label={ALL_CHATS.copy.pinnedGroup} data-sidebar-section="pinned" data-testid="pinned-group" data-count={shown.length} className="mb-2 flex flex-col">
      <GroupHead testId="pinned" label={ALL_CHATS.copy.pinnedGroup} count={shown.length} open={fold.open} onToggle={() => fold.set(!fold.open)}
        icon={<Pin aria-hidden className="size-icon-sm" />} rollup={<SectionRollup rollup={rollup} />} />
      {fold.open ? (
        <div className="flex flex-col">
          {shown.map((id) => {
            const x = sessions[id];
            if (!x) return null;
            const p = projects[x.projectId];
            return <SessionRow key={id} session={x} now={now} nested active={openId === id} place={p ? (isQuickChat(p) ? ALL_CHATS.copy.noProject : projectLabel(p)) : undefined}
              onSelect={() => { if (openId !== id) hintSwitch('chat'); void actions.openChat(x.projectId, id); }} />;
          })}
        </div>
      ) : null}
    </section>
  );
}

/**
 * ticket 1264: the folded "Settled N" group at the end of the chat list: finished, quiet chats (sidebar/settled.ts) out of the working list, newest
 * activity first. A chat leaves it by itself when something happens in it. Folded by default; the fold is remembered.
 */
export function SettledSection() {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const fold = useSidebarFold('settled');
  // The one reader of the host's merged pull requests for this window (Settled also counts a chat whose PR merged).
  const merged = useMergedChats(true);
  useEffect(() => { if (merged) useMergedPrs.setState({ merged }); }, [merged]);
  const settled = useSettledIds();
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const only = useIdx(focusedProjectId);
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const ids = useMemo(() => [...settled].filter((id) => { const x = sessions[id]; const p = x ? projects[x.projectId] : undefined; return !!x && !!p && !p.archived && !isQuickChat(p) && (only === null || x.projectId === only); })
    .sort((a, b) => byActivity(sessions[a]!, sessions[b]!)), [settled, sessions, projects, only]);
  if (ids.length === 0) return null;
  return (
    <section aria-label={ALL_CHATS.copy.settledGroup} data-sidebar-section="settled" data-testid="settled-group" data-count={ids.length} className="mt-2 flex flex-col">
      <GroupHead testId="settled" label={ALL_CHATS.copy.settledGroup} count={ids.length} open={fold.open} onToggle={() => fold.set(!fold.open)}
        actions={<Tooltip label={ALL_CHATS.copy.settledHint}><IconButton label={ALL_CHATS.copy.settledGroup} size="xs" variant="quiet" onClick={() => actions.openAllChats(null, 'settled')}><ListFilter /></IconButton></Tooltip>} />
      {fold.open ? ids.map((id) => {
        const x = sessions[id]!;
        return <SessionRow key={id} session={x} now={now} nested active={openId === id} place={projectLabel(projects[x.projectId])} onSelect={() => void actions.openChat(x.projectId, id)} />;
      }) : null}
    </section>
  );
}
