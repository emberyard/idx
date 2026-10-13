import { keysFor, RENDERER } from '#config';
import { FolderPlus, House, Settings, SquarePen } from 'lucide-react';
import { type ReactNode, useEffect, useMemo } from 'react';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { sidebarProjects } from '../store/selectors';
import { IconButton, Tooltip } from '../ui';
import { ChatsList } from './ChatsList';
import { ProjectRow } from './ProjectRow';
import { WindowsTip } from './WindowsTip';

function NavItem({ icon, label, keys, current, onClick }: { icon: ReactNode; label: string; keys: string; current: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-current={current || undefined} onClick={onClick}
      className={cn('group flex h-row-slim w-full items-center gap-2 rounded-md px-2.5 text-left text-sm font-medium text-sidebar-foreground transition-quick',
        current ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
      {icon}
      <span className="flex-1">{label}</span>
      <span className="hidden text-xs text-sidebar-muted-foreground group-hover:inline group-focus-visible:inline">{formatShortcut(keys)}</span>
    </button>
  );
}

/**
 * ticket 66 project-first sidebar: Home and New chat, then every project (each expands in place to its chats, the one in
 * front expanded), then Quick chats (collapsed by default). Status lives on the dots; a project with chats waiting on
 * you carries a count. `rail` is kept for callers that still pass one (nothing in the app does since ticket 66).
 */
export function Sidebar({ rail }: { rail?: ReactNode }) {
  const projects = useIdx((s) => s.projects);
  const onHome = useIdx((s) => s.activeProjectId === null && s.view === 'chat');
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  const list = useMemo(() => sidebarProjects(projects), [projects]);
  // Every project's chats (status dots, counts, expansion): one cross-project list, shared with Home.
  useEffect(() => { if (store.getState().recentLoad.status === 'idle') void loadAllSessions(client, store); }, [client, store]);
  return (
    <nav aria-label="Sidebar" data-home={onHome || undefined} className="surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex flex-col gap-0.5 px-2 pt-2">
        <NavItem icon={<House aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="Home" keys={keysFor('home.go')} current={onHome} onClick={() => actions.goHome()} />
        <NavItem icon={<SquarePen aria-hidden className="size-icon shrink-0 text-sidebar-muted-foreground" />} label="New chat" keys={keysFor('chat.new')} current={false} onClick={() => void actions.newChat()} />
      </div>
      {rail}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <section aria-label="Projects" className="flex flex-col gap-0.5">
          <div className="flex h-control-sm items-center gap-1 pl-2.5 pr-1">
            <h2 className="flex-1 text-xs font-medium text-sidebar-muted-foreground">Projects</h2>
            <Tooltip label="Add a project folder" keys={keysFor('project.open')}>
              <IconButton label="Add a project folder" size="xs" variant="ghost-muted" onClick={() => void actions.addFolder()}><FolderPlus /></IconButton>
            </Tooltip>
          </div>
          {list.length === 0 ? (
            <p className="px-2.5 py-1 text-xs text-sidebar-subtle-foreground">Add a folder to start a project ({formatShortcut(keysFor('project.open'))}).</p>
          ) : (
            <ul aria-label="Projects" className="flex flex-col gap-0.5">
              {list.map((p) => <ProjectRow key={p.id} project={p} now={now} />)}
            </ul>
          )}
        </section>
        <div className="mt-3 border-t border-sidebar-border pt-2"><ChatsList /></div>
      </div>
      <WindowsTip />
      <footer className="flex h-control items-center px-2 pb-2">
        <Tooltip label="Settings" keys={keysFor('settings.open')}>
          <IconButton label="Settings" size="sm" variant="ghost-muted" onClick={() => actions.openSettings()}><Settings /></IconButton>
        </Tooltip>
      </footer>
    </nav>
  );
}
