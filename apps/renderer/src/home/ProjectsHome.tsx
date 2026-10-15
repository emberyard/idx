import { keysFor, PRODUCT_NAME, RENDERER } from '#config';
import { ExternalLink, FlaskConical, Folder, FolderPlus, MessageSquare, Search } from 'lucide-react';
import { forwardRef, type KeyboardEvent, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ProjectBrowserList } from '../browse/Browser';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useReadingWidth } from '../lib/readingWidth';
import { useFolderDrop } from '../lib/useFolderDrop';
import { useNow } from '../lib/useNow';
import { OPEN_OWN_WINDOW } from '../sidebar/RowActions';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { type ChatRow, chatTitle, projectLabel, homeProjectList, isListedProject, isProjectBusy, type ProjectSummary, sidebarChats } from '../store/selectors';
import type { HomeSort } from '../store/store';
import { YantraHomeButton } from '../yantra-import/YantraPicker';
import { Button, IconButton, SkeletonList, StatusGlyph, Tooltip, Truncate } from '../ui';

/** Lets the composer hand the keyboard to the list: ↓ lands on the first row, ↑ on the last. */
export interface ProjectsHomeHandle { focusEdge(dir: 'first' | 'last'): boolean }

const ITEM = '[data-home-item],[data-browser-search]';
export { shortPath } from '../browse/Browser';

function QuickChatItem({ row, now }: { row: ChatRow; now: number }) {
  const actions = useActions();
  const busy = useIdx((s) => isProjectBusy(s, row.project.id));
  const g = busy === 'needs_you' ? glyphFor('needs_you') : busy === 'working' ? glyphFor('working') : glyphFor(row.session?.status ?? 'idle');
  return (
    <li className="group flex h-row-slim items-center gap-2.5 rounded-md px-2.5 transition-quick hover:bg-hover" data-home-quick-chat={row.project.id}>
      <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={g.kind} label={g.label} /></span>
      <button type="button" data-home-item onClick={() => void actions.openChat(row.project.id)} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Truncate text={chatTitle(row)} className="min-w-0 flex-1 text-sm text-foreground" />
        <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">{formatAge(now - row.lastAt)}</span>
      </button>
      {/* ticket 113: a quick chat opens in its own window like any project. */}
      <Tooltip label={OPEN_OWN_WINDOW}>
        <IconButton label={OPEN_OWN_WINDOW} size="xs" variant="ghost-muted" className="opacity-0 transition-quick group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => void actions.openProjectWindow(row.project.id)}><ExternalLink /></IconButton>
      </Tooltip>
    </li>
  );
}

/**
 * ticket 66 projects home (launch with nothing in front, ⌘0, the sidebar's Home): under the quick-chat composer, every
 * project with its live status, chat count and last activity (sorted by recent activity or name, filtered by the search
 * box; both persist per window), each with Open and Open in own window. Then the newest quick chats, one row per quick
 * chat. ↑/↓ move between rows, ↵ opens one, Esc (or ↑ on the first row) goes back to the composer.
 */
export const ProjectsHome = forwardRef<ProjectsHomeHandle>(function ProjectsHome(_props, ref) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const width = useReadingWidth();
  const now = useNow(RENDERER.ageTickMs);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const hidden = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const load = useIdx((s) => s.recentLoad);
  const filter = useIdx((s) => s.nav.homeFilter);
  const totalProjects = useMemo(() => Object.values(projects).filter(isListedProject).length, [projects]);
  const chats = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return sidebarChats({ projects, sessions, pendingArchive: hidden }).filter((r) => !q || chatTitle(r).toLowerCase().includes(q));
  }, [projects, sessions, hidden, filter]);
  const shownChats = chats.slice(0, RENDERER.nav.homeQuickChats);
  void attention;
  const box = useRef<HTMLDivElement>(null);

  // Fresh every time Home shows: chats of projects that are not open in this window are not in the store yet.
  useEffect(() => { void loadAllSessions(client, store); }, [client, store]);

  const items = () => Array.from(box.current?.querySelectorAll<HTMLElement>(ITEM) ?? []);
  useImperativeHandle(ref, () => ({
    focusEdge(dir) {
      const all = items();
      const el = dir === 'first' ? all[0] : all.at(-1);
      el?.focus();
      return el !== undefined;
    },
  }), []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    if (e.key === 'Escape') { e.preventDefault(); actions.focusComposer(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); all[Math.min(at + 1, all.length - 1)]?.focus(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (at === 0) actions.focusComposer(); else all[at - 1]?.focus(); }
  };
  const firstLoad = load.status !== 'ready' && load.status !== 'error' && Object.keys(sessions).length === 0;
  const nothing = totalProjects === 0 && chats.length === 0 && !filter;
  // ticket 99: a folder dropped on Projects becomes a project (elsewhere on Home a drop attaches to the quick chat).
  const folderDrop = useFolderDrop();

  return (
    <div ref={box} onKeyDown={onKeyDown} className={cn('@container mx-auto flex w-full flex-col gap-6 px-gutter pt-2 pb-8', width)}>
      <section aria-label="Projects" data-folder-drop={folderDrop.over || undefined} {...folderDrop.handlers}
        className={cn('-m-2 flex flex-col gap-2 rounded-xl p-2', folderDrop.over && 'ring-2 ring-ring/60')}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-sm font-medium text-foreground">Projects{totalProjects > 0 ? <span className="ml-1.5 tabular-nums text-subtle-foreground">{totalProjects}</span> : null}</h2>
          <Tooltip label={`New sandbox: a project in a folder ${PRODUCT_NAME} keeps for you`} keys={keysFor('sandbox.new')}>
            <Button size="xs" variant="ghost" onClick={() => void actions.newSandbox()}><FlaskConical aria-hidden />New sandbox</Button>
          </Tooltip>
          <Tooltip label="Add folder as project" keys={keysFor('project.open')}>
            <Button size="xs" variant="outline" onClick={() => void actions.addFolder()}><FolderPlus aria-hidden />Add folder</Button>
          </Tooltip>
          <YantraHomeButton />
        </div>
        {firstLoad ? <SkeletonList rows={3} rowClassName="h-session-card" label="Loading projects" /> : null}
        {/* ticket 76: the same project browser as "All projects…", inline: search, sort, virtualised for hundreds. */}
        {!firstLoad && totalProjects > 0 ? <ProjectBrowserList persist className="h-home-list rounded-xl border border-border bg-card" /> : null}
        {!firstLoad && totalProjects === 0 ? <p className="px-1 text-sm text-muted-foreground">No projects yet. Add a folder (or drop one here), or start a sandbox.</p> : null}
      </section>
      {chats.length > 0 ? (
        <section aria-label="Quick chats" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-foreground">Quick chats</h2>
          <ul aria-label="Quick chats" className="flex flex-col gap-0.5">
            {shownChats.map((r) => <QuickChatItem key={r.project.id} row={r} now={now} />)}
          </ul>
          {chats.length > shownChats.length ? (
            <button type="button" onClick={() => actions.openBrowser({ kind: 'chats', projectId: null })}
              className="self-start rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-quick hover:bg-hover hover:text-foreground">
              {`All ${chats.length} quick chats`}
            </button>
          ) : null}
        </section>
      ) : null}
      {nothing && !firstLoad ? (
        <p role="status" className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <MessageSquare aria-hidden className="size-icon-sm" />Your projects and quick chats will show up here.
        </p>
      ) : null}
    </div>
  );
});
