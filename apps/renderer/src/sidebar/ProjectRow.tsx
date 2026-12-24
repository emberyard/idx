import { useCalmScreen } from '../store/calmScreen';
import { ALL_CHATS, LISTS, NEEDS_YOU, PROJECT_ROLLUP, SIDEBAR_COLUMN, SIDEBAR_FIND, SIDEBAR_NAV } from '#config';
import { Pin, Plus } from 'lucide-react';
import { type DragEvent, type KeyboardEvent, type MouseEvent, memo, useMemo, useRef, useState } from 'react';
import type { Project } from '../host/rpc';
import { preload } from '../host/preload';
import { useOpenInEntries } from '../lib/editor';
import { PlaceIcon, ProjectColourDot } from '../shell/PlaceIcon';
import { placeMenu, placeNoun, placeTargets } from '../shell/placeMenu';
import { cn } from '../lib/cn';
import { isContextMenuKey } from '../lib/dom';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { activityAt, projectLabel, projectChats, isRunning, projectSummary, selectActiveSessionId } from '../store/selectors';
import { TryRows } from '../compare/TryRows';
import { triesFor, tryNeedsCount, useTryHideRev } from '../compare/tryHide';
import { Row, StatusGlyph, Tooltip, Truncate } from '../ui';
import { lookOf } from '../ui/attentionVisual';
import { VirtualList } from '../ui/VirtualList';
import { modeForProject } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { ModeBadge, projectMarkKind, RestAge, RowMark, rowWhenLine } from './marks';
import { itemShown } from './layout';
import { glyphFor } from './status';
import { ICON_SLOT, ROW_EMPTY, ROW_NESTED, ROW_SHELF } from './geometry';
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
import { useListedAbove } from '../work/standing';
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
/** The marks that follow a project's name: pinned, and a mode other than New chat's (a row's meta, or after the name in ProjectName). */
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
 * ticket 1756: the indent guide of an open project's chats, a file tree's hairline: 1 px, the neutral sidebar border token (never amber or red, never a state),
 * full height of the list, in the gap left of the chat rows under the project's chevron column. It is not a state bar and carries no meaning of its own.
 */
export function IndentGuide({ shelf = false }: { /** ticket 1757: under a shelf heading (the chats with no project) the guide hangs from the heading's icon, one step left of a project's. */ shelf?: boolean }) {
  return <span aria-hidden data-indent-guide className={cn('pointer-events-none absolute inset-y-0 w-px bg-sidebar-border', shelf ? 'left-[calc(--spacing(2)+var(--spacing-icon)/2)]' : 'left-[calc(var(--spacing-tree-indent)+--spacing(2)+var(--spacing-icon)/2)]')} />;
}
/**
 * ticket 1259: the project line reads as a group header, not as another row: caption size (12), medium weight, tertiary ink; hover brings it to the
 * sidebar ink. The chats under it start their titles on the header's text column (the tree indent equals the header's icon column), so no guide line is needed.
 */
/** ticket 1877: a project heading with no folder icon. Ticket 1899: a quiet label (13 px, medium, second ink), so it never shouts over the chats under it, which are what a person clicks. */
const PROJECT_HEADING = '[&_[data-row-title]]:type-meta [&_[data-row-title]]:font-medium [&_[data-row-title]]:text-sidebar-muted-foreground';
export const PROJECT_HEADER = '[&_[data-row-title]]:sidebar-head [&_[data-row-title]]:text-sidebar-header-foreground hover:[&_[data-row-title]]:text-sidebar-foreground';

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
  const ageOn = usePrefs((p) => itemShown(p, 'rowAge'));
  const sectioned = useSectionIndex();
  const above = useListedAbove(); // ticket 1923: a chat in Needs you, To review or Working is not listed again here
  const nestRev = useNestRev();
  const masterOn = useMasterOn(); // ticket 1587: the master chat has its own Master row, not a place in this list
  // ticket 1329: a worker is listed under its lead's row, not as a chat of its own.
  const chats = useMemo(() => { const st = { sessions, pendingArchive: pending }; return expanded ? projectChats(st, project.id).filter((s) => !above.has(s.id) && !isMasterShown(s, masterOn) && !sectioned.has(s.id) && nestedUnder(s, st, sectioned) === null && (!tag || s.smart?.tags.includes(tag))) : []; }, [expanded, sessions, pending, project.id, tag, sectioned, hideRev, nestRev, masterOn, above]);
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
  const calm = useCalmScreen(); // ticket 1877: a project is a heading, its chats at the same left edge
  const markWords = mark === 'needs' ? PROJECT_ROLLUP.copy.waiting(waiting || 1) : mark === 'failed' ? PROJECT_ROLLUP.copy.failed(rollup?.failed ?? 1) : glyphFor('working').label;
  // ticket 1557: every project row shows its New chat mark, faint at rest and full on hover or focus; an empty project also keeps its text row.
  const newChat = { label: SIDEBAR_NAV.copy.newChatNamed(projectLabel(project)), run: () => void actions.newChatInProject(project.id) };
  return (
    // ticket 1746: an open project is a shaded block, so the eye sees where its chats start and end.
    <li className={cn('flex flex-col', calm ? 'mb-sidebar-gap-group' : expanded && 'mb-sidebar-gap-group rounded-lg bg-overlay-hover/40 pb-1')} data-project-row={project.id} data-expanded={expanded || undefined}>
      <div className="group/proj relative">
        <Row
          variant="list" size="md" selected={active && !activeSession} onClick={open} trailingOnHover={false} trailingOverlay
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
          {...(ageOn && latestAt !== null ? { titleFull: [projectLabel(project), SIDEBAR_FIND.projectChats(summary.chats), rowWhenLine(latestAt, now, '')].join(' \u00b7 ') } : {})}
          // Design v5: the fold chevron (down = open, right = folded) and the name; at the right, a folded project's roll-up mark or its chat count.
          // ticket 1841: only the project you are in has the strong name; the others read at the normal row weight (what needs you shows through its attention mark).
          // ticket 1746: the fold chevron, then the folder icon, then the name: a project reads as a folder, a chat as a line of text.
          // ticket 1757: ONE icon on the row (the folder, open when its chats are listed), one level in under the shelf heading; the chevron is gone (the row folds on click, → and ←).
          leading={calm ? undefined : <PlaceIcon project={project} open={expanded} className="size-icon" />}
          meta={
            // ticket 1757 right grid: R2 a quiet mark (what waits on you, else the working ring), R1 what a folded project says: how many wait, how many work, when it was last used. An open project says nothing (its chats do).
            <>{calm ? <ProjectColourDot projectId={project.id} /> : null}<RowEnd r2Replaced r1Replaced
              r2={mark ? <RowMark kind={mark} label={markWords} />
                : fresh > 0 ? <span data-project-fresh={fresh} className="inline-flex"><StatusGlyph kind={lookOf({ state: 'new_reply', reason: null }).glyph} label={PROJECT_ROLLUP.copy.newReplies(fresh)} title={PROJECT_ROLLUP.copy.newReplies(fresh)} /></span> : null}
              r1={mark === 'needs' || mark === 'failed' ? <span data-project-summary={mark} className="font-medium text-sidebar-foreground">{mark === 'needs' ? waiting : rollup?.failed ?? 1}</span>
                : folded && workingCount > 0 ? <Tooltip bare label={SIDEBAR_COLUMN.copy.projectWorking(workingCount)}><span data-project-summary="working">{workingCount}</span></Tooltip>
                : expanded || summary.chats === 0 ? null : ageOn && latestAt !== null ? <span data-project-age className="inline-flex"><RestAge at={latestAt} now={now} /></span>
                : <span data-project-count={summary.chats}>{summary.chats}</span>} /></>
          }
          trailing={
            <RowActions inRow label="Project actions" menuOpen={menuOpen} onMenuOpenChange={setMenuOpen} dotsRef={dots}
              newChat={{ label: newChat.label, run: newChat.run }}
              entries={() => placeMenu(project, actions, { rename: () => setRenaming(true), ...(reorder ? { move: moveEntries(reorder.visible, project.id, (to) => move(project.id, to)) } : {}), openIn, places: placeTargets(store.getState(), project.id), close: () => actions.closeProject(project.id) })} />
          }
          controlProps={{
            // ticket 1837: double-click the project's name to rename it, like a chat row (single click still folds / unfolds).
            onDoubleClick: () => setRenaming(true),
            className: cn(ROW_SHELF, '[&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-body]>.flex-1]:min-w-10', calm ? PROJECT_HEADING : active ? '[&_[data-row-title]]:project-title [&_[data-row-title]]:text-foreground-strong' : '[&_[data-row-title]]:text-sidebar-foreground'),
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
          {calm ? null : <IndentGuide />}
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
          <ChatListTail projectId={project.id} listed={shown.length} total={shown.length + sections.snoozed.length + sections.parked.length} moreCount={sections.more.length} older={sections.parked} snoozed={sections.snoozed} idle={sections.idle.length} extra={list.extra} setExtra={list.setExtra} olderOpen={list.olderOpen} setOlderOpen={list.setOlderOpen} cap={list.cap} nested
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

/** ticket 76: opens the chat browser for this project (or for quick chats when `projectId` is null). */
/** ticket 1264: the quiet "Show more" row at the end of a long group: the next page of its chats, in place. (Every chat: View all chats, at the end of the list.) */
export function ShowAllChats({ projectId, total, nested = false, onExpand }: { projectId: string | null; total: number; nested?: boolean; onExpand: () => void }) {
  return (
    <Row variant="list" size="sm" title={ALL_CHATS.copy.showMore} leading={<span aria-hidden />} rootProps={{ 'data-hidden-count': total } as never}
      onClick={onExpand} controlProps={{ ...(nested ? { className: ROW_NESTED } : {}), 'data-show-all-chats': projectId ?? 'quick' }} />
  );
}
