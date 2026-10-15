import { useEdgeFadeY } from '../lib/useEdgeFade';
import { openShortcutsGuide } from '../keys/guideStore';
import { hintShortcut } from '../keys/hints';
import { keysFor, SHORTCUT_LEARNING } from '#config';
import { Archive, ChevronDown, House, Keyboard, Settings, SquarePen } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { useArchive } from '../archive/useArchive';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useFolderDrop } from '../lib/useFolderDrop';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { focusedProjectId, projectLabel, thisProjectId } from '../store/selectors';
import { Button, IconButton, Tooltip, Truncate } from '../ui';
import { PlaceIcon } from '../shell/PlaceIcon';
import { placeNoun } from '../shell/placeMenu';
import { ChatsList } from './ChatsList';
import { NeedsYouRail } from './NeedsYouRail';
import { OtherProjects } from './OtherProjects';
import { SidebarHold, useSidebarHold } from './stableOrder';
import { ThisProject } from './ThisProject';
import { WindowsTip } from './WindowsTip';
import { UpdateFooter } from '../shell/UpdateFooter';

function NavItem({ icon, label, keys, current, onClick }: { icon: ReactNode; label: string; keys: string; current: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-current={current || undefined} onClick={() => { onClick(); hintShortcut(keys, label); }}
      className={cn('group flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium text-sidebar-foreground transition-quick',
        current ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
      {icon}
      <span className="flex-1">{label}</span>
      <span className="hidden text-xs text-sidebar-muted-foreground group-hover:inline group-focus-visible:inline">{formatShortcut(keys)}</span>
    </button>
  );
}

/**
 * IDX-295 sidebar (design: Confluence IDX > How IDX works > Sidebar navigation). Top to bottom: Home and New chat, NEEDS YOU
 * (only when a chat in any project waits), THIS PROJECT (the one in front: pinned and recent chats, New chat), OTHER PROJECTS
 * (one closed line each, a fold; "Projects" when none is in front), QUICK CHATS (a fold), then Archived, Settings and Shortcuts.
 * A project's own window (ticket 76) swaps Home / New chat for a switcher (the project's name opens the project browser) and
 * has no Other projects: one project, one window. Rows never move under the pointer (stableOrder.ts).
 */
export function Sidebar() {
  const focused = useIdx(focusedProjectId);
  const current = useIdx(thisProjectId);
  const onHome = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const ref = useRef<HTMLElement>(null);
  const hold = useSidebarHold(ref);
  const scroller = useRef<HTMLDivElement>(null);
  const scrollFade = useEdgeFadeY(scroller);
  // ticket 99: a folder dragged from Finder onto the sidebar becomes a project.
  const folderDrop = useFolderDrop();
  // Every project's chats (status dots, counts, expansion): one cross-project list, shared with Home.
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return (
    <SidebarHold.Provider value={hold}>
      <nav ref={ref} aria-label="Sidebar" data-home={onHome || undefined} data-window-role={focused ? 'project' : 'main'}
        data-folder-drop={folderDrop.over || undefined} {...folderDrop.handlers}
        className={cn('surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
          folderDrop.over && 'ring-2 ring-inset ring-ring/60')}>
        {focused ? <ProjectSwitcher projectId={focused} /> : (
          <div className="flex flex-col gap-0.5 px-2 pt-2">
            <NavItem icon={<House aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Home" keys={keysFor('home.go')} current={onHome} onClick={() => actions.goHome()} />
            <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={keysFor('chat.new')} current={false} onClick={() => void actions.newChat()} />
          </div>
        )}
        <NeedsYouRail />
        {/* ticket 82: rows scrolled under Home / New chat fade out instead of showing half a row under a hard edge. */}
        <div ref={scroller} onScroll={scrollFade.onScroll} data-fade={scrollFade.fade === 'none' ? undefined : scrollFade.fade}
          className="edge-fade-y min-h-0 flex-1 overflow-y-auto px-2 py-2">
          <div>
            <div className="flex flex-col gap-3">
              {current ? <ThisProject projectId={current} header={!focused} /> : null}
              {focused ? null : <OtherProjects currentId={current} />}
            </div>
            <div className="mt-3 border-t border-sidebar-border pt-2"><ChatsList /></div>
          </div>
        </div>
        <WindowsTip />
        <ArchivedEntry />
        <UpdateFooter />
        <footer className="flex h-control items-center gap-1 px-2 pb-2">
          <Tooltip label="Settings" keys={keysFor('settings.open')}>
            <IconButton label="Settings" size="sm" variant="ghost-muted" onClick={() => actions.openSettings()}><Settings /></IconButton>
          </Tooltip>
          {/* ticket 183: the guide is always one click away. Footer next to Settings: rarely used, so out of the way of the daily controls and no risk of a misclick. */}
          <Tooltip label="All keyboard shortcuts" keys={keysFor('shortcuts.guide')}>
            <Button size="sm" variant="ghost-muted" data-testid="shortcuts-button" onClick={() => openShortcutsGuide()}>
              <Keyboard aria-hidden />{SHORTCUT_LEARNING.copy.shortcutsButton}
            </Button>
          </Tooltip>
        </footer>
      </nav>
    </SidebarHold.Provider>
  );
}

/** ticket 174: archived things are hidden, never deleted: this entry (always there, with the count) is where they are. */
function ArchivedEntry() {
  const actions = useActions();
  const current = useIdx((s) => s.view === 'archive');
  const store = useIdxStore();
  const entries = useArchive().data?.entries;
  const count = entries?.length ?? 0;
  useEffect(() => {
    if (!entries) return;
    const byProject: Record<string, number> = {};
    for (const e of entries) if (e.kind === 'session') byProject[e.projectId] = (byProject[e.projectId] ?? 0) + 1;
    store.setState({ archiveByProject: byProject });
  }, [entries, store]);
  return (
    <div className="px-2 pb-1">
      <button type="button" data-archived-entry aria-current={current || undefined} onClick={() => actions.openArchive()}
        className={cn('flex h-control-sm w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground',
          current && 'bg-sidebar-row-active text-sidebar-foreground')}>
        <Archive aria-hidden className="size-icon-sm shrink-0" />
        <span className="flex-1">Archived <span className="tabular-nums text-sidebar-subtle-foreground">({count})</span></span>
      </button>
    </div>
  );
}

/** ticket 76 a project's own window: the project's name ▾ (opens the project browser) and its New chat. */
function ProjectSwitcher({ projectId }: { projectId: string }) {
  const actions = useActions();
  const project = useIdx((s) => s.projects[projectId]);
  const name = projectLabel(project);
  return (
    <div className="flex flex-col gap-0.5 px-2 pt-2" data-project-switcher={projectId}>
      <button type="button" aria-haspopup="dialog" aria-label={`Project: ${name}. Switch project`} onClick={() => actions.openBrowser({ kind: 'projects' })}
        className="flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-semibold text-sidebar-foreground transition-quick hover:bg-sidebar-row-hover">
        <PlaceIcon project={project} className="size-icon shrink-0 text-sidebar-muted-foreground" />
        <Truncate text={name} className="min-w-0 flex-1" />
        <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-sidebar-muted-foreground" />
      </button>
      <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label={`New chat in this ${placeNoun(project)}`} keys={keysFor('session.new')} current={false}
        onClick={() => void actions.newChatInProject(projectId)} />
    </div>
  );
}
