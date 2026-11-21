import { ALL_CHATS, CHAT_LIST, LISTS, NEEDS_YOU, SIDEBAR_NAV } from '#config';
import { ChevronRight, Pin } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type MouseEvent, useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import { useOpenInEntries } from '../lib/editor';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { placeMenu, placeNoun, placeTargets } from '../shell/placeMenu';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { projectLabel, projectChats, projectSummary, selectActiveSessionId } from '../store/selectors';
import { IconButton, Row, StatusGlyph, Tooltip, Truncate } from '../ui';
import { VirtualList } from '../ui/VirtualList';
import { modeForProject } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { Age, ModeBadge } from './marks';
import { ICON_SLOT, ROW_NESTED } from './geometry';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { useHostSettings } from '../settings/row';
import { modeBadge } from './rowDetail';
import { glyphFor } from './status';
import { InlineEdit } from '../ui/InlineEdit';
import { PROJECT_MIME } from '../shell/drag';
import { RowActions, disarmDrag, pressToDrag } from './RowActions';
import { dragEndAsClick, dragSlop } from '../lib/clickSlop';
import { SessionRow } from './SessionRow';
import { notPinned, useWaitingIds, withoutWaiting } from './waitingOnce';
import { useSettledIds } from './settled';
import { useSectionIndex } from './sections';
import { useSmartTag } from './smartTag';
import type { MoveTo } from './manualOrder';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, reorderDrag, type RowReorder, useReorderTarget } from './reorder';
import { ChatListTail, useProjectChatList } from './ChatListTail';
import { useRowFlip } from './rowFlip';

import { rollupFor, useAttentionByProject } from '../store/attention';
import { SectionRollup } from './RollupMark';
import { hoverText, useProjectCard } from '../projects/cards';

/**
 * ticket 382 the project line (level 2 of the sidebar: section > project > chat), the same in This project and Other projects: the
 * project's icon in its own accent (the only place the accent shows), the name in semibold, the mode badge only when the project
 * starts chats in a mode other than New chat does. The icon never changes on hover: the whole row drags, so there is no grip; keyboard reorder is the Move entries in the project menu.
 */
/** The marks that follow a project's name: sandbox, pinned, and a mode other than New chat's (a row's meta, or after the name in ProjectName). */
export function ProjectMarks({ project }: { project: Project }) {
  // Select the two primitive mode ids, never the badge object: a selector that returns a new object each call loops forever as soon as a badge exists.
  const projectMode = usePrefs(() => modeForProject(project.id));
  const newChatMode = usePrefs(() => modeForProject(null));
  const held = useHostSettings().data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const mode = modeBadge(projectMode, newChatMode, held);
  return (
    <>
      <SandboxBadge project={project} />
      {project.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status shrink-0 text-sidebar-muted-foreground"><title>Pinned: stays in the order you set</title></Pin> : null}
      {mode ? <ModeBadge info={mode} /> : null}
    </>
  );
}
export function ProjectName({ project, icon = true }: { project: Project; /** ticket 1176: false when the row puts the icon in its own 24 px slot. */ icon?: boolean }) {
  return (
    <>
      {icon ? <span className={ICON_SLOT}><PlaceIcon project={project} className="size-icon" /></span> : null}
      <Truncate text={projectLabel(project)} className="min-w-0 text-sm font-normal text-foreground-strong" />
      <ProjectMarks project={project} />
    </>
  );
}

/** ticket 382 the chats under a project (each chat row indents itself so its glyph sits under the project's icon). */
export const PROJECT_CHATS = 'flex flex-col';
/**
 * ticket 424: chats nested under a project hang from a hairline guide that drops from the project's chevron column (no hue): the eye sees
 * "these chats belong to that project" at a glance, the same way a file tree does.
 */
export const PROJECT_CHATS_NESTED = `${PROJECT_CHATS} relative`;
/**
 * ticket 1259: the project line reads as a group header, not as another row: caption size (12), medium weight, tertiary ink; hover brings it to the
 * sidebar ink. The chats under it start their titles on the header's text column (the tree indent equals the header's icon column), so no guide line is needed.
 */
export const PROJECT_HEADER = '[&_[data-row-title]]:type-caption [&_[data-row-title]]:text-sidebar-subtle-foreground hover:[&_[data-row-title]]:text-sidebar-foreground';

/**
 * ticket 66: one project in the sidebar. The row opens the project (its newest chat); the chevron expands it in place to
 * its chats, newest first. Waiting chats are counted on the row (collapsed or not).
 * Hover: "+" (new chat in it), "Open in own window" and ⋯. Dragging the row out of the window opens the project in a new window (main tracks
 * the drop like a strip tab's tear-off); dragging it onto another row of its group reorders (ticket 383, the tab strip follows).
 */
/** `reorder` (ticket 298): the group this project sits in and the group as shown (Pinned, or the active ones). */
export function ProjectRow({ project, now, reorder }: { project: Project; now: number; reorder?: RowReorder }) {
  const actions = useActions();
  const store = useIdxStore();
  const openIn = useOpenInEntries();
  const expanded = useIdx((s) => s.nav.expanded.includes(project.id));
  const active = useIdx((s) => s.activeProjectId === project.id && s.view === 'chat');
  const activeSession = useIdx((s) => (s.activeProjectId === project.id ? selectActiveSessionId(s) : null));
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const summary = useMemo(() => projectSummary({ sessions, pendingArchive: pending, attention, permissions }, project), [sessions, pending, attention, permissions, project]);
  const tag = useSmartTag();
  const sectioned = useSectionIndex();
  const settled = useSettledIds(); // ticket 1264
  const waitingIds = useWaitingIds(); // ticket 1183: a chat that waits on you is in the Needs you group only
  const chats = useMemo(() => (expanded ? withoutWaiting(projectChats({ sessions, pendingArchive: pending }, project.id).filter((s) => notPinned(s) && !settled.has(s.id) && !sectioned.has(s.id) && (!tag || s.smart?.tags.includes(tag))), waitingIds, active ? activeSession : null) : []), [expanded, sessions, pending, project.id, tag, waitingIds, active, activeSession, settled, sectioned]);
  const card = useProjectCard(project.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const dots = useRef<HTMLButtonElement | null>(null);
  // ticket 76 / 563: pinned chats, then the recent ones (capped; See more adds a page), then N older chats and View all. Order never moves under the pointer.
  const list = useProjectChatList(project.id, chats, activeSession, now);
  const { sections } = list;
  const byId = useMemo(() => new Map(chats.map((x) => [x.id, x])), [chats]);
  // Pin / Unpin is a deliberate move (applies at once); activity re-sorts wait (stableOrder).
  const chatOrder = list.order;
  const shown = [...chatOrder.pinnedIds.map((id) => ({ id, group: chatOrder.pinned })), ...chatOrder.recentIds.map((id) => ({ id, group: chatOrder.recent }))].flatMap(({ id, group }) => { const x = byId.get(id); return x ? [{ x, group }] : []; });
  // ticket 653: a re-sort slides the rows into place.
  const listRef = useRef<HTMLDivElement | null>(null);
  useRowFlip(listRef, shown.map(({ x }) => x.id).join('\n'));
  const move = (id: string, to: MoveTo) => { if (reorder) moveInList(actions, reorder.list, reorder.visible, id, to); };
  const target = useReorderTarget(reorder, project.id, move);
  // ticket 165: ⌘-click opens it in a new window, ⌥-click brings it here (it moves; one project, one window).
  const open = (e: { metaKey: boolean; altKey: boolean }) => {
    if (e.metaKey) { void actions.openProjectWindow(project.id); return; }
    if (e.altKey) { void actions.bringProjectHere(project.id); return; }
    // ticket 1183 (UX-17): the project line toggles its chats in place, in every view; a chat row opens the chat. The tree is the same wherever you are.
    actions.toggleExpanded(project.id);
  };
  // ticket 382: the project's state at the right, by shape: a spinner while a chat works, a diamond + count while chats wait on you; idle says nothing.
  // ticket 652: folded, a reply you have not read in one of its chats shows the chat row's ink dot here (needs you still wins; it clears with the row's dot).
  const byProject = useAttentionByProject();
  // ticket 1264: folded, the three-dot roll-up (waiting, failed, new reply) so the whole sidebar can stay folded.
  const fresh = !expanded ? rollupFor(byProject, [project.id]) : null;
  // ticket 1183 (R2A2): amber means "needs you" and shows one way: the chat's own row in the Needs you group (and the Inbox count). A project row never wears the amber triangle for the same chat.
  const dot = summary.status === 'working' ? { ...glyphFor('working'), kind: 'running' as const } : null; // ticket 617 / 630: a still ring in lists, one spinner only (chat header)
  if (renaming) {
    return (
      <li className="flex min-h-row-slim items-center px-1">
        <InlineEdit value={project.name} label="Rename project" className="w-full" onDone={(next) => {
          setRenaming(false);
          if (next) void actions.renameProject(project.id, next);
          requestAnimationFrame(() => dots.current?.focus());
        }} />
      </li>
    );
  }
  // The hover + is gone (New chat has three doors: the sidebar button, the key and the palette); an empty project keeps its one text row.
  const newChat = { label: SIDEBAR_NAV.copy.newChatNamed(projectLabel(project)), run: () => void actions.newChatInProject(project.id) };
  return (
    <li className={cn('mt-1 flex flex-col', expanded && 'mb-1')} data-project-row={project.id} data-expanded={expanded || undefined}>
      <div className="group/proj relative">
        <Row
          variant="list" size="sm" selected={active && !activeSession} accent onClick={open} trailingOnHover={false}
          className={cn('group', DROP_LINE)}
          rootProps={{ 'data-menu-open': menuOpen || undefined, ...target } as never}
          title={projectLabel(project)}
          // ticket 1259: a project is a quiet group header (caption size, medium, tertiary ink) with its fold chevron in the icon column; the chats under it carry the weight.
          leading={<span aria-hidden data-project-fold className="size-icon" />}
          meta={
            <span className="flex items-center gap-1.5">
              {/* The unread ink dot is the folded row's state. It stays on screen. Age and the other marks stay hover-only. */}
              <SectionRollup rollup={fresh} />
            <span className="hidden group-hover:grid group-focus-within:grid group-data-[menu-open]:grid">
              {/* ticket 1183 (R2-06, 1.9, 1.15): one mark for a project's state (a glyph, never a count: the Inbox row counts); its age shows only on hover. */}
              <span data-row-trail className="col-start-1 row-start-1 flex shrink-0 items-center justify-end gap-1.5 text-xs transition-quick group-hover:opacity-0 group-focus-within:opacity-0 group-data-[menu-open]:opacity-0">
                <ProjectMarks project={project} />
                {fresh ? null : dot ? <StatusGlyph kind={dot.kind} label={summary.waiting > 0 ? NEEDS_YOU.count(summary.waiting) : dot.label} /> : null}
              </span>
              <span data-row-age className="col-start-1 row-start-1 justify-self-end text-xs opacity-0 transition-quick group-hover:mr-14 group-hover:opacity-100 group-focus-within:mr-14 group-focus-within:opacity-100 group-data-[menu-open]:opacity-0"><Age at={summary.activity} now={now} /></span>
            </span>
            </span>
          }
          trailing={
            <RowActions inRow label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots}
              {...(expanded ? { find: { label: ALL_CHATS.copy.findInProject(projectLabel(project)), run: () => actions.openAllChats(project.id) }, newChat: { label: newChat.label, run: newChat.run } } : {})}
              entries={() => placeMenu(project, actions, { rename: () => setRenaming(true), ...(reorder ? { move: moveEntries(reorder.visible, project.id, (to) => move(project.id, to)) } : {}), openIn, places: placeTargets(store.getState(), project.id), close: () => actions.closeProject(project.id) })} />
          }
          controlProps={{
            className: PROJECT_HEADER,
            'data-project-open': '',
            'aria-description': [`${projectLabel(project)}: click to show or hide its chats, drag to reorder`, hoverText(card, now)].filter(Boolean).join('\n\n'),
            ...pressToDrag,
            draggable: undefined,
            onDragStart: (e: DragEvent<HTMLElement>) => { e.dataTransfer.setData(PROJECT_MIME, project.id); e.dataTransfer.effectAllowed = 'move'; dragSlop.begin(e); if (reorder) reorderDrag.start(reorder.list, project.id); preload().drag.start(project.id); },
            onDrag: (e: DragEvent<HTMLElement>) => dragSlop.note(e),
            onDragEnd: (e: DragEvent<HTMLElement>) => { disarmDrag(e); reorderDrag.end(); preload().drag.end(); dragEndAsClick(e); },
            onContextMenu: (e: MouseEvent<HTMLElement>) => { e.preventDefault(); setMenuOpen(true); },
            onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
              if (isContextMenuKey(e)) { e.preventDefault(); setMenuOpen(true); return; }
              // ticket 249: → opens the project's chats in place, ← closes them (the chevron does the same with the mouse).
              if (e.key === 'ArrowRight' && !expanded) { e.preventDefault(); actions.toggleExpanded(project.id, true); }
              else if (e.key === 'ArrowLeft' && expanded) { e.preventDefault(); actions.toggleExpanded(project.id, false); }
            },
          }}
        />
        {/* ticket 1176 (SB4): the project's icon sits in the one icon column; the chevron takes its place while the row is hovered or focused. */}
        <Tooltip label={expanded ? 'Hide its chats' : 'Show its chats (→)'} className="absolute left-1 top-0.5">
          <IconButton label={expanded ? `Collapse ${projectLabel(project)}` : `Expand ${projectLabel(project)}`} aria-expanded={expanded} size="xs" variant="quiet" data-no-roving=""
            onClick={() => actions.toggleExpanded(project.id)}
            className="text-sidebar-subtle-foreground hover:text-sidebar-foreground">
            <ChevronRight aria-hidden className={cn('transition-quick', expanded && 'rotate-90')} />
          </IconButton>
        </Tooltip>
      </div>
      {expanded ? (
        <div ref={listRef} className={PROJECT_CHATS_NESTED}>
          {shown.length > LISTS.virtualizeOver ? (
            <VirtualList items={shown} rowPx={NEEDS_YOU.rowPx.one} label={projectLabel(project)} virtualizeOver={LISTS.virtualizeOver} className="max-h-80"
              getKey={(item) => item.x.id}
              renderRow={({ x, group }) => (
                <SessionRow session={x} now={now} nested active={active && activeSession === x.id} reorder={group} yieldMark
                  onSelect={() => void actions.openChat(project.id, x.id)} />
              )} />
          ) : shown.map(({ x, group }) => (
            <SessionRow key={x.id} session={x} now={now} nested active={active && activeSession === x.id} reorder={group} yieldMark
              onSelect={() => void actions.openChat(project.id, x.id)} />
          ))}
          <ChatListTail projectId={project.id} listed={shown.length} total={chats.length} moreCount={sections.more.length} older={sections.parked} snoozed={sections.snoozed} extra={list.extra} setExtra={list.setExtra} olderOpen={list.olderOpen} setOlderOpen={list.setOlderOpen} cap={list.cap} nested
            renderRow={(x) => <SessionRow key={x.id} session={x} now={now} nested active={active && activeSession === x.id} yieldMark onSelect={() => void actions.openChat(project.id, x.id)} />} />
          {chats.length === 0 ? (
            <Row variant="list" size="sm" title={SIDEBAR_NAV.copy.noChatsNewChat} leading={<span aria-hidden />}
              onClick={newChat.run} controlProps={{ className: ROW_NESTED, 'data-new-chat-in': project.id, 'aria-label': newChat.label, 'aria-description': SIDEBAR_NAV.copy.newChatIn(placeNoun(project)) }} />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** ticket 76: opens the chat browser for this project (or for quick chats when `projectId` is null). */
/** ticket 1264: the quiet "Show more" row at the end of a long group: the next page of its chats, in place. (Every chat: View all chats, at the end of the list.) */
export function ShowAllChats({ projectId, total, nested = false, onExpand }: { projectId: string | null; total: number; nested?: boolean; onExpand: () => void }) {
  return (
    <Row variant="list" size="sm" title={ALL_CHATS.copy.showMore} leading={<span aria-hidden />} rootProps={{ 'data-hidden-count': total } as never}
      onClick={onExpand} controlProps={{ ...(nested ? { className: ROW_NESTED } : {}), 'data-show-all-chats': projectId ?? 'quick' }} />
  );
}
