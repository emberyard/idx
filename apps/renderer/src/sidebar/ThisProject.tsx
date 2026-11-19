import { hintSwitch } from '../keys/hints';
import { RENDERER, SIDEBAR_LAYOUT, SIDEBAR_NAV } from '#config';
import { FoldChevron } from '../ui/Fold';
import { useSidebarFold } from './layout';
import { Plus } from 'lucide-react';
import { Button, Row, Tooltip } from '../ui';
import { useMemo, useRef, useState } from 'react';
import { useOpenInEntries } from '../lib/editor';
import { useNow } from '../lib/useNow';
import { placeMenu, placeNoun, placeTargets } from '../shell/placeMenu';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { projectChats, projectLabel, selectActiveSessionId } from '../store/selectors';
import { InlineEdit } from '../ui/InlineEdit';
import { cn } from '../lib/cn';
import { RowActions } from './RowActions';
import { PROJECT_CHATS, PROJECT_CHATS_NESTED, ProjectName } from './ProjectRow';
import { ChatListTail, useProjectChatList } from './ChatListTail';
import { StartedElsewhereRow } from './StartedElsewhereRow';
import { SectionLabel } from './marks';
import { ICON_SLOT, ROW_PAD, ROW_NESTED } from './geometry';
import { PlaceIcon } from '../shell/PlaceIcon';
import { SessionRow } from './SessionRow';
import { useWaitingIds } from './waitingOnce';
import { rollupFor, useAttentionByProject } from '../store/attention';
import { SectionRollup } from './RollupMark';
import type { RowReorder } from './reorder';
import { useRowFlip } from './rowFlip';


/**
 * ticket 295 THIS PROJECT: the project in front, always open and visually apart from the rest: its name in the header (the ⋯ is
 * its menu), then pinned chats, recent chats (working, waiting, the one in front, or used lately; the rest are one
 * "All N chats" away) and New chat in this project. A project's own window passes `header={false}` (its switcher is the header).
 * Rows never move under the pointer (stableOrder.ts).
 */
export function ThisProject({ projectId, header = true }: { projectId: string; header?: boolean }) {
  const actions = useActions();
  const store = useIdxStore();
  const openIn = useOpenInEntries();
  const now = useNow(RENDERER.ageTickMs);
  const project = useIdx((s) => s.projects[projectId]);
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const activeSession = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const [menuOpen, setMenuOpen] = useState(false);
  const foldPref = useSidebarFold('thisProject');
  // ticket 1183 (UX-06): group headers appear once there are two projects; with one, the project line stands alone and its chats are always shown.
  const several = useIdx((st) => st.windowProjectIds.filter((id) => st.projects[id] && !st.projects[id]!.archived).length > 1);
  const fold = { open: !several || foldPref.open, set: foldPref.set };
  const byProject = useAttentionByProject();
  const [renaming, setRenaming] = useState(false);
  const dots = useRef<HTMLButtonElement | null>(null);
  const waiting = useWaitingIds();
  // A chat that waits stays in Needs you. The one open in front also stays in this list, so the open row does not vanish.
  const chats = useMemo(() => projectChats({ sessions, pendingArchive: pending }, projectId).filter((c) => !waiting.has(c.id) || c.id === activeSession), [sessions, pending, projectId, waiting, activeSession]);
  const list = useProjectChatList(projectId, chats, activeSession, now);
  const { sections } = list;
  const byId = useMemo(() => new Map(chats.map((x) => [x.id, x])), [chats]);
  const { pinnedIds, recentIds: order, pinned: pinnedGroup, recent: recentGroup } = list.order;
  // ticket 653: a re-sort slides the rows into place.
  const listRef = useRef<HTMLDivElement | null>(null);
  useRowFlip(listRef, [...pinnedIds, ...order].join('\n'));
  const row = (group: RowReorder) => (id: string) => {
    const x = byId.get(id);
    return x ? <SessionRow key={x.id} session={x} now={now} nested={header} active={activeSession === x.id} reorder={group} yieldMark onSelect={() => { if (activeSession !== x.id) hintSwitch('chat'); void actions.openChat(projectId, x.id); }} /> : null;
  };
  if (!project) return null;
  const noun = placeNoun(project);
  const name = projectLabel(project);
  const newChatTitle = SIDEBAR_NAV.copy.newChatIn(noun);
  return (
    <section aria-label={SIDEBAR_NAV.copy.thisProject} data-sidebar-section="this-project" data-this-project={projectId} className="flex flex-col gap-px">
      {header ? (
        <>
          {/* ticket 382: the section header, the same style as every other section; the project is the row under it. */}
          {/* ticket 617: the header folds the project's chats (remembered); a right-click offers Move section up / down. */}
          {several ? (
          <h2 data-section-head className="flex h-control-sm items-center group-label">
            <Tooltip label={SIDEBAR_LAYOUT.copy.foldHint} className="h-full min-w-0 flex-1">
              <Button variant="quiet" size="sm" aria-expanded={fold.open} onClick={() => fold.set(!fold.open)} className="w-full min-w-0 justify-start gap-2">
                <FoldChevron open={fold.open} className="text-muted-foreground" /><SectionLabel label={SIDEBAR_NAV.copy.thisProject} />
                {/* ticket 652: folded, the project's chats roll up onto the header: needs you wins, else the new-reply dot. */}
                {fold.open ? null : <SectionRollup rollup={rollupFor(byProject, [projectId])} />}
              </Button>
            </Tooltip>
          </h2>
          ) : null}
          {renaming ? (
            <div className="flex min-h-row-slim items-center px-1">
              <InlineEdit value={project.name} label="Rename project" className="w-full" onDone={(next) => {
                setRenaming(false);
                if (next) void actions.renameProject(projectId, next);
                requestAnimationFrame(() => dots.current?.focus());
              }} />
            </div>
          ) : (
            <div className="group relative" data-menu-open={menuOpen || undefined} data-this-project-row>
              {/* The chevron slot stays empty: this project is always open, and its icon lines up with the projects below. */}
              <div className={cn('flex min-h-control-sm items-center gap-2 rounded-md pr-2 transition-quick group-hover:pr-20 group-focus-within:pr-20 group-data-[menu-open]:pr-20', ROW_PAD)}>
                <span className={ICON_SLOT}><PlaceIcon project={project} className="size-icon" /></span>
                <span className="flex min-w-0 flex-1 items-center gap-2"><ProjectName project={project} icon={false} /></span>
              </div>
              <RowActions label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-0.5"
                newChat={{ label: SIDEBAR_NAV.copy.newChatNamed(name), run: () => void actions.newChatInProject(projectId) }}
                entries={() => placeMenu(project, actions, { rename: () => setRenaming(true), openIn, places: placeTargets(store.getState(), projectId), close: () => actions.closeProject(projectId) })} />
            </div>
          )}
        </>
      ) : null}
      {header && !fold.open ? null : <div ref={listRef} className={header ? PROJECT_CHATS_NESTED : PROJECT_CHATS}>
        {pinnedIds.map(row(pinnedGroup))}
        {chats.length === 0 ? null : order.map(row(recentGroup))}
        <ChatListTail projectId={projectId} listed={pinnedIds.length + order.length} total={chats.length} moreCount={sections.more.length} older={sections.parked} snoozed={sections.snoozed} extra={list.extra} setExtra={list.setExtra} olderOpen={list.olderOpen} setOlderOpen={list.setOlderOpen} cap={list.cap} nested={header}
          renderRow={(x) => <SessionRow key={x.id} session={x} now={now} nested={header} active={activeSession === x.id} onSelect={() => { if (activeSession !== x.id) hintSwitch('chat'); void actions.openChat(projectId, x.id); }} />} />
        {/* ticket 716: chats for this folder started outside the app (Labs: Chats started elsewhere). */}
        <StartedElsewhereRow projectId={projectId} nested={header} />
        {/* ticket 790: the text row only when the project has no chats. With chats, the header + is the same action. */}
        {chats.length === 0 && activeSession === null ? (
          <Row variant="list" size="sm" className={header ? ROW_NESTED : undefined} title={SIDEBAR_NAV.copy.noChatsNewChat} leading={<Plus aria-hidden />}
            onClick={() => void actions.newChatInProject(projectId)} controlProps={{ 'data-new-chat-in': projectId, 'aria-label': SIDEBAR_NAV.copy.newChatNamed(name), 'aria-description': newChatTitle }} />
        ) : null}
      </div>}
    </section>
  );
}
