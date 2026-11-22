import { ALL_CHATS, CHAT_LIST, CHAT_SECTIONS, RENDERER } from '#config';
import { ShowAllChats } from './ProjectRow';
import { useChatListLimits } from './ChatListTail';
import { Ellipsis, Folder, ListFilter, Pencil, Pin, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { hintSwitch } from '../keys/hints';
import { useNow } from '../lib/useNow';
import { chatAttention, rollupOf } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { byActivity, focusedProjectId, isQuickChat, isUnread, projectLabel, selectActiveSessionId } from '../store/selectors';
import { useMergedChats } from './autoPark';
import { useMergedPrs, useSettledIds } from './settled';
import { nestedUnder, useNestRev, workersUnder } from './nest';
import { pinnedChatIds } from './pinned';
import { Button, DropdownMenu, IconButton, Tooltip } from '../ui';
import { cn } from '../lib/cn';
import { InlineEdit } from '../ui/InlineEdit';
import { usePrefs } from '../theme/prefs';
import { sectionOps, useSectionIndex, useSectionRename } from './sections';
import { FoldChevron } from '../ui/Fold';
import { ICON_SLOT } from './geometry';
import { useSidebarFold } from './layout';
import { SectionRollup } from './RollupMark';
import { SectionHead } from './marks';
import { SessionRow } from './SessionRow';
import { useStableOrder } from './stableOrder';
import { NO_IDS } from './waitingOnce';

/**
 * The header of a sidebar group. Design v5: the label is small caps in the tertiary ink, no icon and no count at rest; the fold chevron shows on hover or
 * focus and a folded group keeps its roll-up. `quiet` is the one folded line at the end of the list ("Earlier · N"): a chevron, plain case, the count after a dot.
 */
export function GroupHead({ label, count, open, onToggle, icon, rollup, actions, testId, quiet = false }: {
  label: string; count?: number | undefined; open: boolean; onToggle(): void; icon?: ReactNode; rollup?: ReactNode; actions?: ReactNode; testId?: string; quiet?: boolean;
}) {
  return (
    <div className="group/head relative flex h-control-sm items-center gap-1" data-group-head={testId}>
      <Tooltip label={ALL_CHATS.copy.foldHint} className="flex min-w-0 flex-1">
        <Button variant="quiet" size="sm" aria-expanded={open} onClick={onToggle} data-testid={testId ? `${testId}-fold` : undefined}
          className="min-w-0 flex-1 justify-start gap-1.5 text-sidebar-header-foreground hover:text-sidebar-foreground">
          {quiet ? <FoldChevron open={open} size="sm" className="text-sidebar-header-foreground" /> : icon ? <span className={ICON_SLOT}>{icon}</span> : null}
          <span className={cn('min-w-0 truncate', quiet ? 'type-meta' : 'sidebar-head')}>{label}</span>
          {count !== undefined && quiet ? <span className="tabular-nums" data-group-count={count}>{'\u00b7'} {count}</span> : null}
          {open ? null : rollup}
          {!quiet ? <span aria-hidden className="ml-auto opacity-0 transition-quick group-hover/head:opacity-100 group-focus-within/head:opacity-100"><FoldChevron open={open} size="sm" className="text-sidebar-header-foreground" /></span> : null}
        </Button>
      </Tooltip>
      {actions ? <span className="flex shrink-0 items-center gap-0.5 pr-1 opacity-0 transition-quick group-hover/head:opacity-100 group-focus-within/head:opacity-100">{actions}</span> : null}
    </div>
  );
}

export function PinnedSection() {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const waiting = NO_IDS;
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const only = useIdx(focusedProjectId);
  const sectioned = useSectionIndex();
  const wanted = useMemo(() => pinnedChatIds({ sessions, projects, pendingArchive }, waiting, openId, only).filter((id) => !sectioned.has(id)),
    [sessions, projects, pendingArchive, waiting, openId, only, sectioned]);
  // Newest activity first, but never moved under the pointer (the new order lands once it leaves the sidebar). Pin / Unpin shows at once.
  const ids = useStableOrder(wanted, '', { newOnTop: true });
  const shown = ids.filter((id) => wanted.includes(id));
  // ticket 1329: a pinned lead keeps its workers under it. The group takes the tree step once a row has rows under it, so the fold button has its gap.
  useNestRev();
  const tree = shown.some((id) => workersUnder(id, { sessions, pendingArchive }, sectioned).length > 0);
  if (shown.length === 0) return null;
  return (
    <section aria-label={ALL_CHATS.copy.pinnedGroup} data-sidebar-section="pinned" data-testid="pinned-group" data-count={shown.length} className="flex flex-col">
      {/* Design v5: a plain label; Pinned is a short list, so it does not fold. */}
      <SectionHead label={ALL_CHATS.copy.pinnedGroup} testId="pinned" />
      <div className="flex flex-col">
          {shown.map((id) => {
            const x = sessions[id];
            if (!x) return null;
            const p = projects[x.projectId];
            return <SessionRow key={id} session={x} now={now} nested={tree} active={openId === id} place={p ? (isQuickChat(p) ? ALL_CHATS.copy.noProject : projectLabel(p)) : undefined}
              onSelect={() => { if (openId !== id) hintSwitch('chat'); void actions.openChat(x.projectId, id); }} />;
          })}
      </div>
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
  const { cap } = useChatListLimits();
  const [extra, setExtra] = useState(0);
  const shownCount = cap + extra;
  const sectioned = useSectionIndex();
  const nestRev = useNestRev();
  const pendingArchive = useIdx((s) => s.pendingArchive);
  // ticket 1329: a settled worker stays under its lead's row.
  const ids = useMemo(() => [...settled].filter((id) => { const x = sessions[id]; if (sectioned.has(id)) return false; if (x && nestedUnder(x, { sessions, pendingArchive }, sectioned) !== null) return false; const p = x ? projects[x.projectId] : undefined; return !!x && !!p && !p.archived && !isQuickChat(p) && (only === null || x.projectId === only); })
    .sort((a, b) => byActivity(sessions[a]!, sessions[b]!)), [settled, sessions, projects, only, sectioned, nestRev, pendingArchive]);
  if (ids.length === 0) return null;
  return (
    <section aria-label={ALL_CHATS.copy.settledGroup} data-sidebar-section="settled" data-testid="settled-group" data-count={ids.length} className="mt-2 flex flex-col">
      <GroupHead testId="settled" quiet label={ALL_CHATS.copy.settledGroup} count={ids.length} open={fold.open} onToggle={() => fold.set(!fold.open)}
        actions={<Tooltip label={ALL_CHATS.copy.settledHint}><IconButton label={ALL_CHATS.copy.settledGroup} size="xs" variant="quiet" onClick={() => actions.openAllChats(null, 'settled')}><ListFilter /></IconButton></Tooltip>} />
      {fold.open ? ids.slice(0, shownCount).map((id) => {
        const x = sessions[id]!;
        return <SessionRow key={id} session={x} now={now} nested active={openId === id} place={projectLabel(projects[x.projectId])} onSelect={() => void actions.openChat(x.projectId, id)} />;
      }) : null}
      {/* A long Settled group lists a page at a time, like a project group. */}
      {fold.open && ids.length > shownCount ? <ShowAllChats projectId="settled" total={ids.length - shownCount} nested onExpand={() => setExtra(extra + CHAT_LIST.pageSize)} /> : null}
    </section>
  );
}

/**
 * ticket 1264 (part 2): the sections the person made (sidebar/sections.ts), under Pinned. Each folds (remembered with the section), its ⋯ renames or
 * deletes it (its chats go back to their projects), and an empty one says so. A chat in a section is listed there only.
 */
export function UserSections() {
  const sections = usePrefs((p) => p.chatSections);
  if (sections.length === 0) return null;
  return <>{sections.map((s) => <UserSection key={s.id} id={s.id} />)}</>;
}

function UserSection({ id }: { id: string }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const section = usePrefs((p) => p.chatSections.find((s) => s.id === id));
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const waiting = NO_IDS;
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const renaming = useSectionRename((r) => r.id === id);
  const [menuOpen, setMenuOpen] = useState(false);
  const ids = useMemo(() => (section?.chatIds ?? []).filter((c) => { const x = sessions[c]; return !!x && !x.archived && !pendingArchive[c] && !!projects[x.projectId] && (c === openId || !waiting.has(c)); })
    .sort((a, b) => byActivity(sessions[a]!, sessions[b]!)), [section, sessions, projects, pendingArchive, waiting, openId]);
  if (!section) return null;
  const C = CHAT_SECTIONS.copy;
  return (
    <section aria-label={section.name} data-sidebar-section="user-section" data-section-id={id} data-count={ids.length} className="mb-2 flex flex-col">
      {renaming ? (
        <div className="flex min-h-row-slim items-center px-1">
          <InlineEdit value={section.name} label={C.renameLabel} className="w-full" onDone={(next) => { useSectionRename.getState().set(null); if (next) sectionOps.rename(id, next); }} />
        </div>
      ) : (
        <GroupHead testId={`section-${id}`} label={section.name} open={section.open} onToggle={() => sectionOps.setOpen(id, !section.open)}
          actions={<DropdownMenu label={C.menu(section.name)} align="end" open={menuOpen} onOpenChange={setMenuOpen}
            entries={menuOpen ? [
              { kind: 'item', id: 'rename', label: C.rename, icon: Pencil, onSelect: () => useSectionRename.getState().set(id) },
              { kind: 'item', id: 'delete', label: C.delete, description: C.deleteHint, icon: Trash2, destructive: true, onSelect: () => sectionOps.remove(id) },
            ] : []}
            trigger={(p) => <IconButton {...p} label={C.menu(section.name)} size="xs" variant="quiet"><Ellipsis /></IconButton>} />} />
      )}
      {section.open ? (ids.length === 0 ? (
        <p data-section-empty className="py-1 pr-2 pl-8 type-meta text-sidebar-subtle-foreground" title={C.emptyHint}>{C.empty}</p>
      ) : ids.map((c) => {
        const x = sessions[c]!;
        const p = projects[x.projectId];
        return <SessionRow key={c} session={x} now={now} nested active={openId === c} place={p ? (isQuickChat(p) ? ALL_CHATS.copy.noProject : projectLabel(p)) : undefined}
          onSelect={() => { if (openId !== c) hintSwitch('chat'); void actions.openChat(x.projectId, c); }} />;
      })) : null}
    </section>
  );
}
