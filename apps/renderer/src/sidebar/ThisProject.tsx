import { hintSwitch } from '../keys/hints';
import { ALL_CHATS, RENDERER, SIDEBAR_LAYOUT, SIDEBAR_NAV } from '#config';
import { useSidebarFold } from './layout';
import { MessageSquarePlus } from 'lucide-react';
import { Button, IconButton, Row, Tooltip, Truncate } from '../ui';
import { useMemo, useRef, useState } from 'react';
import { useOpenInEntries } from '../lib/editor';
import { useNow } from '../lib/useNow';
import { placeMenu, placeNoun, placeTargets } from '../shell/placeMenu';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { projectChats, projectLabel, selectActiveSessionId } from '../store/selectors';
import { TryRows } from '../compare/TryRows';
import { triesFor, tryNeedsCount, useTryHideRev } from '../compare/tryHide';
import { InlineEdit } from '../ui/InlineEdit';
import { cn } from '../lib/cn';
import { RowActions } from './RowActions';
import { PROJECT_CHATS, PROJECT_CHATS_NESTED, ProjectMarks } from './ProjectRow';
import { ChatListTail, useProjectChatList } from './ChatListTail';
import { StartedElsewhereRow } from './StartedElsewhereRow';
import { ROW_EMPTY, ROW_NESTED } from './geometry';
import { SessionRow } from './SessionRow';
import { nestedUnder, useNestRev, workersUnder } from './nest';
import { useSettledIds } from './settled';
import { useSectionIndex } from './sections';
import { rollupFor, useAttentionByProject } from '../store/attention';
import { SectionRollup } from './RollupMark';
import type { RowReorder } from './reorder';
import { useRowFlip } from './rowFlip';
import { MasterRow } from '../master/MasterRow';
import { isMasterShown, useMasterOn } from '../master/useMaster';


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
  const sectioned = useSectionIndex(); // ticket 1264: a chat in a section the person made is listed there
  const settled = useSettledIds(); // ticket 1264: finished, quiet chats are in the Settled group
  const hideRev = useTryHideRev();
  const nestRev = useNestRev();
  const masterOn = useMasterOn(); // ticket 1587: the master chat has its own Master row, not a place in this list
  // ticket 1329: a worker is listed under its lead's row, not as a chat of its own.
  const chats = useMemo(() => { const st = { sessions, pendingArchive: pending }; return projectChats(st, projectId).filter((x) => !isMasterShown(x, masterOn) && !sectioned.has(x.id) && nestedUnder(x, st, sectioned) === null && !settled.has(x.id)); }, [sessions, pending, projectId, settled, sectioned, hideRev, nestRev, masterOn]);
  // A window of one project has no project line, so its rows start at the edge. Once a row has rows under it the list takes the tree step, so the fold button has its gap.
  const tree = header || triesFor(projectId).length > 0 || chats.some((x) => workersUnder(x.id, { sessions, pendingArchive: pending }, sectioned).length > 0);
  const list = useProjectChatList(projectId, chats, activeSession, now);
  const { sections } = list;
  const byId = useMemo(() => new Map(chats.map((x) => [x.id, x])), [chats]);
  const { pinnedIds, recentIds: order, pinned: pinnedGroup } = list.order;
  // ticket 653: a re-sort slides the rows into place.
  const listRef = useRef<HTMLDivElement | null>(null);
  useRowFlip(listRef, [...pinnedIds, ...order].join('\n'));
  const row = (group: RowReorder | undefined) => (id: string) => {
    const x = byId.get(id);
    return x ? <SessionRow key={x.id} session={x} now={now} nested={tree} active={activeSession === x.id} reorder={group} onSelect={() => { if (activeSession !== x.id) hintSwitch('chat'); void actions.openChat(projectId, x.id); }} /> : null;
  };
  if (!project) return null;
  const noun = placeNoun(project);
  const name = projectLabel(project);
  const newChatTitle = SIDEBAR_NAV.copy.newChatIn(noun);
  return (
    <section aria-label={SIDEBAR_NAV.copy.thisProject} data-sidebar-section="this-project" data-this-project={projectId} className="flex flex-col">
      {header ? (
        <>
          {/* ticket 1259: one header line per project, the same as Other projects: the fold chevron, then the project name in caption size and
              tertiary ink; its chats carry the weight. (The separate "This project" label above it was a second header for the same thing.) */}
          {renaming ? (
            <div className="flex min-h-row-slim items-center px-1">
              <InlineEdit value={project.name} label="Rename project" className="w-full" onDone={(next) => {
                setRenaming(false);
                if (next) void actions.renameProject(projectId, next);
                requestAnimationFrame(() => dots.current?.focus());
              }} />
            </div>
          ) : (
            <div className="group relative mt-1" data-reveal-group="" data-menu-open={menuOpen || undefined} data-this-project-row>
              <h2 data-section-head className={cn('group-label flex h-control-sm items-center gap-2 rounded-md pr-8 transition-quick group-hover:pr-24 group-focus-within:pr-24 group-data-[menu-open]:pr-24')}>
                <Tooltip label={SIDEBAR_LAYOUT.copy.foldHint} className="flex min-w-0 flex-1">
                  <Button variant="quiet" size="xs" aria-expanded={fold.open} onClick={() => fold.set(!fold.open)}
                    className="min-w-0 flex-1 justify-start gap-2 text-sidebar-header-foreground hover:text-sidebar-foreground">
                    <Truncate text={name} className="min-w-0 sidebar-head" />
                    <ProjectMarks project={project} />
                    {fold.open ? null : <SectionRollup rollup={(() => { const base = rollupFor(byProject, [projectId]); const extra = tryNeedsCount(projectId, sessions); return extra === 0 ? base : { state: 'needs_you' as const, count: (base?.count ?? 0) + extra, waiting: (base?.waiting ?? 0) + extra, failed: base?.failed ?? 0, fresh: base?.fresh ?? 0 }; })()} />}
                  </Button>
                </Tooltip>
              </h2>
              {/* ticket 1734: the project's New chat is always on its header, folded or open, hover or not; the other actions reveal beside it. */}
              <span className="absolute top-0.5 right-1 flex items-center">
                <Tooltip label={SIDEBAR_NAV.copy.newChatNamed(name)}>
                  <IconButton label={SIDEBAR_NAV.copy.newChatNamed(name)} size="xs" variant="quiet" data-row-new-chat data-testid="row-new-chat" onClick={() => void actions.newChatInProject(projectId)}><MessageSquarePlus /></IconButton>
                </Tooltip>
              </span>
              <RowActions label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots} className="top-0.5 right-8"
                {...(fold.open ? { find: { label: ALL_CHATS.copy.viewAllIn(name), run: () => actions.openAllChats(projectId) } } : {})}
                entries={() => placeMenu(project, actions, { rename: () => setRenaming(true), openIn, places: placeTargets(store.getState(), projectId), close: () => actions.closeProject(projectId) })} />
            </div>
          )}
        </>
      ) : null}
      {header && !fold.open ? null : <div ref={listRef} className={header ? PROJECT_CHATS_NESTED : PROJECT_CHATS}>
        <MasterRow projectId={projectId} nested={tree} />
        <TryRows projectId={projectId} nested={tree} />
        {pinnedIds.map(row(pinnedGroup))}
        {chats.length === 0 ? null : order.map(row(undefined))}
        <ChatListTail projectId={projectId} listed={pinnedIds.length + order.length} total={chats.length} moreCount={sections.more.length} older={sections.parked} snoozed={sections.snoozed} idle={sections.idle.length} extra={list.extra} setExtra={list.setExtra} olderOpen={list.olderOpen} setOlderOpen={list.setOlderOpen} cap={list.cap} nested={tree}
          renderRow={(x) => <SessionRow key={x.id} session={x} now={now} nested={tree} active={activeSession === x.id} onSelect={() => { if (activeSession !== x.id) hintSwitch('chat'); void actions.openChat(projectId, x.id); }} />} />
        {/* ticket 716: chats for this folder started outside the app (Labs: Chats started elsewhere). */}
        <StartedElsewhereRow projectId={projectId} nested={tree} />
        {/* ticket 790: the text row only when the project has no chats. With chats, the header + is the same action. */}
        {chats.length === 0 && activeSession === null && triesFor(projectId).length === 0 ? (
          <Row variant="list" size="sm" title={SIDEBAR_NAV.copy.noChatsNewChat} leading={<MessageSquarePlus aria-hidden />}
            onClick={() => void actions.newChatInProject(projectId)} controlProps={{ className: cn(tree && ROW_NESTED, ROW_EMPTY), 'data-new-chat-in': projectId, 'aria-label': SIDEBAR_NAV.copy.newChatNamed(name), 'aria-description': newChatTitle }} />
        ) : null}
      </div>}
    </section>
  );
}
