import { keysFor, RENDERER } from '#config';
import { ExternalLink, Folder, FolderPlus, MessageSquare, Search } from 'lucide-react';
import { forwardRef, type KeyboardEvent, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useReadingWidth } from '../lib/readingWidth';
import { useNow } from '../lib/useNow';
import { OPEN_OWN_WINDOW } from '../sidebar/RowActions';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions } from '../store/hydrate';
import { type ChatRow, chatTitle, projectLabel, homeProjectList, isProjectBusy, type ProjectSummary, sidebarChats } from '../store/selectors';
import type { HomeSort } from '../store/store';
import { Button, IconButton, SkeletonList, StatusGlyph, Tooltip, Truncate } from '../ui';

/** Lets the composer hand the keyboard to the list: ↓ lands on the first row, ↑ on the last. */
export interface ProjectsHomeHandle { focusEdge(dir: 'first' | 'last'): boolean }

const ITEM = '[data-home-item]';
const SORTS: ReadonlyArray<{ id: HomeSort; label: string }> = [{ id: 'recent', label: 'Recent' }, { id: 'name', label: 'Name' }];

/** The last two folders of a path ("…/code/site"); the full path is the tooltip. */
export function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join('/')}`;
}

function statusText(p: ProjectSummary): string {
  if (p.status === 'waiting') return p.waiting === 1 ? 'Waiting on you' : `${p.waiting} waiting on you`;
  return p.status === 'working' ? 'Working' : 'Idle';
}

function ProjectItem({ p, now }: { p: ProjectSummary; now: number }) {
  const actions = useActions();
  const glyph = p.status === 'waiting' ? { kind: 'approval' as const, label: statusText(p) } : p.status === 'working' ? glyphFor('working') : null;
  const meta = `${p.chats === 1 ? '1 chat' : `${p.chats} chats`} · ${formatAge(now - p.lastAt)}`;
  return (
    <li data-home-project={p.project.id} className="group flex items-center gap-3 px-3 py-2.5">
      <span className="flex size-icon shrink-0 items-center justify-center">
        {glyph ? <StatusGlyph kind={glyph.kind} label={glyph.label} /> : <Folder aria-hidden className="size-icon text-muted-foreground" />}
      </span>
      <button type="button" data-home-item onClick={() => void actions.openChat(p.project.id)} className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Truncate text={projectLabel(p.project)} className="text-sm font-medium text-foreground" />
        <span title={p.project.path} className="min-w-0 truncate text-xs text-muted-foreground">{shortPath(p.project.path)}</span>
      </button>
      <span className="hidden shrink-0 flex-col items-end gap-0.5 text-xs tabular-nums @md:flex">
        <span className={cn(p.status === 'waiting' ? 'text-warning-foreground' : p.status === 'working' ? 'text-muted-foreground' : 'text-subtle-foreground')}>{statusText(p)}</span>
        <span className="text-subtle-foreground">{meta}</span>
      </span>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="xs" variant="outline" onClick={() => void actions.openChat(p.project.id)}>Open</Button>
        <Tooltip label={OPEN_OWN_WINDOW}>
          <IconButton label={`${OPEN_OWN_WINDOW}: ${projectLabel(p.project)}`} size="xs" variant="ghost-muted" onClick={() => void actions.openProjectWindow(p.project.id)}><ExternalLink /></IconButton>
        </Tooltip>
      </div>
    </li>
  );
}

function QuickChatItem({ row, now }: { row: ChatRow; now: number }) {
  const actions = useActions();
  const busy = useIdx((s) => isProjectBusy(s, row.project.id));
  const g = busy === 'needs_you' ? glyphFor('needs_you') : busy === 'working' ? glyphFor('working') : glyphFor(row.session?.status ?? 'idle');
  const sessionId = row.session?.id;
  return (
    <li className="group flex h-row-slim items-center gap-2.5 rounded-md px-2.5 transition-quick hover:bg-hover" data-home-quick-chat={row.project.id}>
      <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind={g.kind} label={g.label} /></span>
      <button type="button" data-home-item onClick={() => void actions.openChat(row.project.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Truncate text={chatTitle(row)} className="min-w-0 flex-1 text-sm text-foreground" />
        <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">{formatAge(now - row.lastAt)}</span>
      </button>
      {sessionId ? (
        <Tooltip label={OPEN_OWN_WINDOW}>
          <IconButton label={OPEN_OWN_WINDOW} size="xs" variant="ghost-muted" className="opacity-0 transition-quick group-hover:opacity-100 focus-visible:opacity-100"
            onClick={() => void actions.popOut({ kind: 'session', projectId: row.project.id, ref: { sessionId } })}><ExternalLink /></IconButton>
        </Tooltip>
      ) : null}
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
  const sort = useIdx((s) => s.nav.homeSort);
  const filter = useIdx((s) => s.nav.homeFilter);
  const [allChats, setAllChats] = useState(false);
  const list = useMemo(() => homeProjectList({ projects, sessions, pendingArchive: hidden, attention }, filter, sort), [projects, sessions, hidden, attention, filter, sort]);
  const totalProjects = useMemo(() => homeProjectList({ projects, sessions, pendingArchive: hidden, attention }, '', sort).length, [projects, sessions, hidden, attention, sort]);
  const chats = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return sidebarChats({ projects, sessions, pendingArchive: hidden }).filter((r) => !q || chatTitle(r).toLowerCase().includes(q));
  }, [projects, sessions, hidden, filter]);
  const shownChats = allChats ? chats : chats.slice(0, RENDERER.nav.homeQuickChats);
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

  return (
    <div ref={box} onKeyDown={onKeyDown} className={cn('@container mx-auto flex w-full flex-col gap-6 px-gutter pt-2 pb-8', width)}>
      <section aria-label="Projects" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-sm font-medium text-foreground">Projects{totalProjects > 0 ? <span className="ml-1.5 tabular-nums text-subtle-foreground">{totalProjects}</span> : null}</h2>
          <label className="relative flex items-center">
            <Search aria-hidden className="pointer-events-none absolute left-2 size-icon-sm text-subtle-foreground" />
            <input type="search" aria-label="Filter projects and quick chats" placeholder="Filter" value={filter}
              onChange={(e) => actions.setNav({ homeFilter: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Escape' && filter) { e.stopPropagation(); actions.setNav({ homeFilter: '' }); } }}
              className="h-control-xs w-40 rounded-md border border-input bg-background pl-7 pr-2 text-xs text-foreground transition-quick placeholder:text-subtle-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
          <div role="radiogroup" aria-label="Sort projects" className="flex rounded-md bg-input/40 p-0.5">
            {SORTS.map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={sort === o.id} onClick={() => actions.setNav({ homeSort: o.id })}
                className={cn('h-control-xs rounded-sm px-2 text-xs transition-quick', sort === o.id ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')}>
                {o.label}
              </button>
            ))}
          </div>
          <Tooltip label="Add a project folder" keys={keysFor('project.open')}>
            <Button size="xs" variant="outline" onClick={() => void actions.addFolder()}><FolderPlus aria-hidden />Add folder</Button>
          </Tooltip>
        </div>
        {firstLoad ? <SkeletonList rows={3} rowClassName="h-session-card" label="Loading projects" /> : null}
        {list.length > 0 ? (
          <ul aria-label="Projects" className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
            {list.map((p) => <ProjectItem key={p.project.id} p={p} now={now} />)}
          </ul>
        ) : !firstLoad && totalProjects > 0 ? (
          <p role="status" className="px-1 text-sm text-muted-foreground">No project matches “{filter.trim()}”.</p>
        ) : !firstLoad && totalProjects === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">No projects yet. Add a folder, or save a quick chat as a project.</p>
        ) : null}
      </section>
      {chats.length > 0 ? (
        <section aria-label="Quick chats" className="flex flex-col gap-1">
          <h2 className="px-2.5 text-xs font-medium text-muted-foreground">Quick chats</h2>
          <ul aria-label="Quick chats" className="flex flex-col gap-0.5">
            {shownChats.map((r) => <QuickChatItem key={r.project.id} row={r} now={now} />)}
          </ul>
          {chats.length > RENDERER.nav.homeQuickChats ? (
            <button type="button" onClick={() => setAllChats(!allChats)}
              className="self-start rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-quick hover:bg-hover hover:text-foreground">
              {allChats ? 'Show fewer' : `Show all ${chats.length}`}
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
