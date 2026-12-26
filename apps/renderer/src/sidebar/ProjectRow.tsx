import { ALL_CHATS, CHAT_LIST, LISTS, NEEDS_YOU, PROJECT_ROLLUP, SIDEBAR_COLUMN, SIDEBAR_FIND, SIDEBAR_NAV, WORDS } from '#config';
import { useAllChatsCount } from '../browse/outside';
import { Pin, Plus } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type MouseEvent, memo, useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import { useOpenInEntries } from '../lib/editor';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeMenu, placeNoun, placeTargets } from '../shell/placeMenu';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { activityAt, projectLabel, projectChats, isRunning, projectSummary, selectActiveSessionId } from '../store/selectors';
import { TryRows } from '../compare/TryRows';
import { triesFor, tryNeedsCount, useTryHideRev } from '../compare/tryHide';
import { Button, Row, StatusGlyph, Tooltip } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { VirtualList } from '../ui/VirtualList';
import { modeForProject } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { ModeBadge, projectMarkKind, RowMark, StateText, rowWhenLine, useTitleLines } from './marks';
import { glyphFor } from './status';
import { ROW_EMPTY, ROW_NESTED, ROW_SHELF } from './geometry';
import { RowEnd } from './RowEnd';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { useHostSettings } from '../settings/row';
import { modeBadge } from './rowDetail';
import { SANDBOX_NAMING } from '@idx/protocol/config';
import { InlineEdit } from '../ui/InlineEdit';
import { PROJECT_MIME } from '../shell/drag';
import { RowActions, disarmDrag, pressToDrag } from './RowActions';
import { dragEndAsClick, dragSlop } from '../lib/clickSlop';
import { SessionRow } from './SessionRow';
import { useSectionIndex } from './sections';
import { nestedUnder, useNestRev, workersUnder } from './nest';
import { useSmartTag } from './smartTag';
import type { MoveTo } from './manualOrder';
import { moveEntries } from './moveEntries';
import { DROP_LINE, moveInList, reorderDrag, type RowReorder, useReorderTarget } from './reorder';
import { ChatListTail, useProjectChatList } from './ChatListTail';
import { useRowFlip } from './rowFlip';
import { MasterRow } from '../master/MasterRow';
import { isMasterShown, useMasterOn } from '../master/useMaster';

import { rollupFor, useAttentionByProject } from '../store/attention';
import { hoverText, useProjectCard } from '../projects/cards';

/**
 * ticket 382 the project line (level 2 of the sidebar: section > project > chat), the same in This project and Other projects: the
 * project's icon in its own accent (the only place the accent shows), the name in semibold, the mode badge only when the project
 * starts chats in a mode other than New chat does. The icon never changes on hover: the whole row drags, so there is no grip; keyboard reorder is the Move entries in the project menu.
 */
/** The marks that follow a project's name: pinned, and a mode other than New chat's (a row's meta). */
export function ProjectMarks({ project }: { project: Project }) {
  // Select the two primitive mode ids, never the badge object: a selector that returns a new object each call loops forever as soon as a badge exists.
  const projectMode = usePrefs(() => modeForProject(project.id));
  const newChatMode = usePrefs(() => modeForProject(null));
  const held = useHostSettings().data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const mode = modeBadge(projectMode, newChatMode, held);
  return (
    <>
      {project.pinned ? <Pin aria-label="Pinned" role="img" className="size-icon-status shrink-0 text-sidebar-muted-foreground"><title>Pinned: stays in the order you set</title></Pin> : null}
      {mode ? <ModeBadge info={mode} /> : null}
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
 * ticket 1756: the indent guide of an open project's chats, a file tree's hairline: 1 px, the neutral sidebar border token (never amber or red, never a state),
 * full height of the list, in the gap left of the chat rows under the project's chevron column. It is not a state bar and carries no meaning of its own.
 */
export function IndentGuide({ front = false }: { /** The project you are in: its line is stronger. */ front?: boolean }) {
  return <span aria-hidden data-indent-guide data-guide-front={front || undefined} className={cn('pointer-events-none absolute top-0 bottom-1.5 left-4 w-px', front ? 'sidebar-guide-front' : 'sidebar-guide')} />;
}
/**
 * ticket 2053 (owner, "light lines"): a project line is its folder and a strong name, one size over its chats, so it is never taken for a chat. A folded one is quieter:
 * it says how many chats it holds.
 */
const PROJECT_HEADING = 'min-h-7.5 py-1.25 [&_[data-row-title]]:type-ui [&_[data-row-title]]:project-title [&_[data-row-meta]]:h-5';
const PROJECT_OPEN = '[&_[data-row-title]]:text-sidebar-foreground [&_[data-row-leading]]:text-sidebar-foreground';
const PROJECT_FOLDED = '[&_[data-row-title]]:text-sidebar-muted-foreground [&_[data-row-leading]]:text-sidebar-muted-foreground';

/**
 * ticket 66: one project in the sidebar. The row opens the project (its newest chat); the chevron expands it in place to
 * its chats, newest first. Waiting chats are counted on the row (collapsed or not).
 * Hover: "+" (new chat in it), "Open in own window" and ⋯. Dragging the row out of the window opens the project in a new window (main tracks
 * the drop like a strip tab's tear-off); dragging it onto another row of its group reorders (ticket 383, the tab strip follows).
 */
/** `reorder` (ticket 298): the group this project sits in and the group as shown (Pinned, or the active ones). */
type ProjectRowProps = { project: Project; now: number; reorder?: RowReorder };
const sameReorder = (a: RowReorder | undefined, b: RowReorder | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.list === b.list && a.visible.length === b.visible.length && a.visible.every((id, i) => id === b.visible[i]));
/**
 * ticket 1349: the list builds a new `reorder` object every render; by value it is the same. Without this every open project re-rendered with
 * all its rows several times on each chat switch (240 project rows and ~6 000 components for one click, measured). What the row reads from the
 * store still re-renders it as before.
 */
export const ProjectRow = memo(ProjectRowView, (a: ProjectRowProps, b: ProjectRowProps) => a.project === b.project && a.now === b.now && sameReorder(a.reorder, b.reorder));

function ProjectRowView({ project, now, reorder }: ProjectRowProps) {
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
  const hideRev = useTryHideRev();
  const summary = useMemo(() => projectSummary({ sessions, pendingArchive: pending, attention, permissions }, project), [sessions, pending, attention, permissions, project, hideRev]);
  const tag = useSmartTag();
  // ticket 1496 (H2): when the newest chat in this project was last active: a folded project says it at rest, so the list reads where the latest work was.
  const latestAt = useMemo(() => { const own = projectChats({ sessions, pendingArchive: pending }, project.id); return own.length > 0 ? Math.max(...own.map(activityAt)) : null; }, [sessions, pending, project.id, hideRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const chatAgents = useIdx((s) => s.chatAgents);
  // ticket 1746: how many chats of this project work now (a folded project says it at its right when nothing waits on you).
  const workingCount = useMemo(() => projectChats({ sessions, pendingArchive: pending }, project.id).filter((x) => isRunning({ chatAgents }, x)).length, [sessions, chatAgents, pending, project.id, hideRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const sectioned = useSectionIndex();
  const nestRev = useNestRev();
  const masterOn = useMasterOn(); // ticket 1587: the master chat has its own Master row, not a place in this list
  // ticket 1329: a worker is listed under its lead's row, not as a chat of its own.
  const chats = useMemo(() => { const st = { sessions, pendingArchive: pending }; return expanded ? projectChats(st, project.id).filter((s) => !isMasterShown(s, masterOn) && !sectioned.has(s.id) && nestedUnder(s, st, sectioned) === null && (!tag || s.smart?.tags.includes(tag))) : []; }, [expanded, sessions, pending, project.id, tag, sectioned, hideRev, nestRev, masterOn]);
  const card = useProjectCard(project.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renamingHere, setRenaming] = useState(false);
  // ticket 1837: a new sandbox's row opens in rename by itself (the store says which project).
  const forced = useIdx((s) => s.renamingProjectId === project.id);
  const renaming = renamingHere || forced;
  const dots = useRef<HTMLButtonElement | null>(null);
  // ticket 76 / 563: pinned chats, then the recent ones (capped; See more adds a page), then N older chats and View all. Order never moves under the pointer.
  const list = useProjectChatList(project.id, chats, activeSession, now);
  const { sections } = list;
  const byId = useMemo(() => new Map(chats.map((x) => [x.id, x])), [chats]);
  // Pin / Unpin is a deliberate move (applies at once); activity re-sorts wait (stableOrder).
  const chatOrder = list.order;
  // ticket 1650: an unpinned chat has no hand-move (group undefined); Pin is the only hand control.
  const shown = [...chatOrder.pinnedIds.map((id) => ({ id, group: chatOrder.pinned })), ...chatOrder.recentIds.map((id) => ({ id, group: undefined as RowReorder | undefined }))].flatMap(({ id, group }) => { const x = byId.get(id); return x ? [{ x, group }] : []; });
  // ticket 653: a re-sort slides the rows into place.
  const listRef = useRef<HTMLDivElement | null>(null);
  useRowFlip(listRef, shown.map(({ x }) => x.id).join('\n'));
  const move = (id: string, to: MoveTo) => { if (reorder) moveInList(actions, reorder.list, reorder.visible, id, to); };
  // ticket 2030: how many chats an open project leaves out of its short list: said on its own line, at the right, as "3 more".
  const total = useAllChatsCount(project.id);
  const listed = shown.length + sections.parked.length + sections.snoozed.length;
  const more = expanded ? Math.max(0, total - listed) : 0;
  const titleLines = useTitleLines();
  const target = useReorderTarget(reorder, project.id, move);
  // ticket 165: ⌘-click opens it in a new window, ⌥-click brings it here (it moves; one project, one window).
  const open = (e: { metaKey: boolean; altKey: boolean }) => {
    if (e.metaKey) { void actions.openProjectWindow(project.id); return; }
    if (e.altKey) { void actions.bringProjectHere(project.id); return; }
    // ticket 1183 (UX-17): the project line toggles its chats in place, in every view; a chat row opens the chat. The tree is the same wherever you are.
    actions.toggleExpanded(project.id);
  };
  // Design v5: a folded project shows at its right the one roll-up mark of the chats inside it (needs you beats failed beats working), else how many chats it holds;
  // an open project shows neither (its chats carry their own marks).
  const byProject = useAttentionByProject();
  const rollup = rollupFor(byProject, [project.id]);
  const tryNeeds = tryNeedsCount(project.id, sessions);
  const waiting = (rollup?.waiting ?? 0) + tryNeeds;
  const mark = expanded ? null : projectMarkKind({ waiting, failed: rollup?.failed ?? 0, working: workingCount > 0 });
  const folded = !expanded;
  // ticket 1889: a folded project says a chat in it finished: the quiet ink dot, under any louder mark (needs you, failed, working).
  const fresh = folded && !mark ? rollup?.fresh ?? 0 : 0;
  const markWords = mark === 'needs' ? PROJECT_ROLLUP.copy.waiting(waiting || 1) : mark === 'failed' ? PROJECT_ROLLUP.copy.failed(rollup?.failed ?? 1) : glyphFor('working').label;
  // ticket 1557: every project row shows its New chat mark, faint at rest and full on hover or focus; an empty project also keeps its text row.
  const newChat = { label: SIDEBAR_NAV.copy.newChatNamed(projectLabel(project)), run: () => void actions.newChatInProject(project.id) };
  return (
    // ticket 1746: an open project is a shaded block, so the eye sees where its chats start and end.
    <li className="mt-2 flex flex-col" data-project-row={project.id} data-expanded={expanded || undefined} data-stands={folded && summary.chats > 0 ? '' : undefined}>
      <div className="group/proj relative">
        <Row
          variant="list" size="sm" selected={active && !activeSession} onClick={open} trailingOnHover={false} trailingOverlay titleLines={titleLines}
          leading={<PlaceIcon project={project} open={expanded} className="size-icon sidebar-folder" />}
          editor={renaming ? (
            <InlineEdit value={project.name} label={SANDBOX_NAMING.renameLabel} className="w-full" onDone={(next) => {
              setRenaming(false);
              if (next) void actions.renameProject(project.id, next);
              // After naming a new sandbox the caret goes to its message box; a rename from the menu returns to the row's ⋯.
              if (forced) store.setState((s) => ({ renamingProjectId: null, composerFocus: s.composerFocus + 1 }));
              else requestAnimationFrame(() => dots.current?.focus());
            }} />
          ) : undefined}
          className={cn('group', DROP_LINE)}
          rootProps={{ 'data-menu-open': menuOpen || undefined, ...target } as never}
          title={projectLabel(project)}
          {...(latestAt !== null ? { titleFull: [projectLabel(project), SIDEBAR_FIND.projectChats(summary.chats), rowWhenLine(latestAt, now, '')].join(' \u00b7 ') } : {})}
          // A folded project says one thing at its right: how many wait on you, how many work, else how many chats it holds.
          meta={
            // ticket 2030: an open project keeps only "3 more" free at rest; New chat and the menu lie over the end of its name while pointed at.
            expanded ? (more > 0 ? <span aria-hidden className="inline-block w-11" /> : null) : (
              <span className="inline-flex items-center gap-2 pr-2">
                {fresh > 0 ? <span data-project-fresh={fresh} className="inline-flex"><StatusGlyph kind={lookOf({ state: 'new_reply', reason: null }).glyph} label={PROJECT_ROLLUP.copy.newReplies(fresh)} title={PROJECT_ROLLUP.copy.newReplies(fresh)} /></span> : null}
                {summary.chats === 0 ? null : <span data-project-count={summary.chats}>{SIDEBAR_FIND.projectChats(summary.chats)}</span>}
                {mark === 'needs' ? <span data-project-summary="needs" data-needs-count={waiting}><StateText kind="needs" text={WORDS.mac.needCount(waiting || 1)} /></span>
                  : mark === 'failed' ? <span data-project-summary="failed"><StateText kind="failed" text={WORDS.state.failed} title={markWords} /></span>
                  : workingCount > 0 ? <Tooltip bare label={SIDEBAR_COLUMN.copy.projectWorking(workingCount)}><span data-project-summary="working" className="inline-flex"><RowMark kind="running" label={markWords} /></span></Tooltip> : null}
              </span>
            )
          }
          trailing={
            // ticket 2044, as drawn: "3 more" stands at the right edge at rest; while the row is pointed at it steps left of New chat and ⋯ (styles.css).
            <span className="flex items-center gap-1">
              {more > 0 ? <MoreInProject projectId={project.id} name={projectLabel(project)} more={more} total={total} idle={sections.idle.length} /> : null}
              <RowActions inRow label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots}
                newChat={{ label: newChat.label, run: newChat.run }}
                entries={() => placeMenu(project, actions, { rename: () => setRenaming(true), ...(reorder ? { move: moveEntries(reorder.visible, project.id, (to) => move(project.id, to)) } : {}), openIn, places: placeTargets(store.getState(), project.id), close: () => actions.closeProject(project.id) })} />
            </span>
          }
          controlProps={{
            // ticket 1837: double-click the project's name to rename it, like a chat row (single click still folds / unfolds).
            onDoubleClick: () => setRenaming(true),
            className: cn(ROW_SHELF, '[&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-body]>.flex-1]:min-w-10', PROJECT_HEADING, expanded || active ? PROJECT_OPEN : PROJECT_FOLDED),
            'data-project-open': '',
            'aria-expanded': expanded,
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
      </div>
      {expanded ? (
        <div ref={listRef} className={PROJECT_CHATS_NESTED}>
          <IndentGuide front={active} />
          <MasterRow projectId={project.id} nested />
          <TryRows projectId={project.id} />
          {/* ticket 1329: a row with workers under it is taller than one line, so such a list is not windowed. */}
          {shown.length > LISTS.virtualizeOver && !shown.some(({ x }) => workersUnder(x.id, { sessions, pendingArchive: pending }, sectioned).length > 0) ? (
            <VirtualList items={shown} rowPx={NEEDS_YOU.rowPx.one} label={projectLabel(project)} virtualizeOver={LISTS.virtualizeOver} className="max-h-80"
              getKey={(item) => item.x.id}
              renderRow={({ x, group }) => (
                <SessionRow session={x} now={now} nested active={active && activeSession === x.id} reorder={group}
                  onSelect={() => void actions.openChat(project.id, x.id)} />
              )} />
          ) : shown.map(({ x, group }) => (
            <SessionRow key={x.id} session={x} now={now} nested active={active && activeSession === x.id} reorder={group}
              onSelect={() => void actions.openChat(project.id, x.id)} />
          ))}
          <ChatListTail projectId={project.id} more={false} listed={shown.length} older={sections.parked} snoozed={sections.snoozed} idle={sections.idle.length} nested
            renderRow={(x) => <SessionRow key={x.id} session={x} now={now} nested active={active && activeSession === x.id} onSelect={() => void actions.openChat(project.id, x.id)} />} />
          {summary.chats === 0 && triesFor(project.id).length === 0 ? (
            <Row variant="list" size="sm" title={SIDEBAR_NAV.copy.newChatRow} leading={<Plus aria-hidden />}
              onClick={newChat.run} controlProps={{ className: cn(ROW_NESTED, ROW_EMPTY), 'data-new-chat-in': project.id, 'data-testid': 'new-chat-row', 'aria-label': newChat.label, 'aria-description': SIDEBAR_NAV.copy.newChatIn(placeNoun(project)) }} />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** ticket 2030: "3 more" on a project's own line: opens the All chats page on this project, like the "more chats" line it replaces. */
function MoreInProject({ projectId, name, more, total, idle }: { projectId: string; name: string; more: number; total: number; idle: number }) {
  const actions = useActions();
  const hint = SIDEBAR_COLUMN.copy.moreChatsHint(SIDEBAR_COLUMN.copy.moreChatsScopeProject(name), total);
  return (
    <Tooltip label={idle > 0 ? `${hint} \u00b7 ${CHAT_LIST.copy.idleCount(idle)}` : hint}>
      <Button size="xs" variant="quiet" className="sidebar-more w-11 shrink-0 justify-end text-sidebar-subtle-foreground" data-testid={`all-chats-line-${projectId}`} data-all-chats-line={projectId} data-hidden-count={more} data-roving="chat"
        onClick={() => actions.openAllChats(projectId)}>{WORDS.mac.moreInProject(more)}</Button>
    </Tooltip>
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
