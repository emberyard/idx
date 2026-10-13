import { LIST_CAPS, RENDERER } from '#config';
import { Archive as ArchiveIcon, FolderClosed, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import type { Project, Session } from '../host/rpc';
import { formatAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { useClient, useIdxStore } from '../store/context';
import { AsyncBoundary, Badge, Button, EmptyState, SkeletonList, toast } from '../ui';
import { ListFilter, ShowAllButton, useCappedList } from '../ui/ListControls';

interface Archived { projects: Project[]; sessions: Session[]; names: Record<string, string> }

async function loadArchived(client: ReturnType<typeof useClient>): Promise<Archived> {
  const [projects, sessions] = await Promise.all([
    client.call('project.list', { includeArchived: true }),
    client.call('session.list', { includeArchived: true }),
  ]);
  return {
    projects: projects.filter((p) => p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt),
    sessions: sessions.filter((s) => s.archived && s.kind !== 'shell').sort((a, b) => b.lastEventAt - a.lastEventAt),
    names: Object.fromEntries(projects.map((p) => [p.id, p.name])),
  };
}

const rowClass = 'flex min-h-row-slim items-center gap-3 border-b border-border px-4 py-2 last:border-b-0';

/**
 * Settings ▸ Archive: archived projects and sessions, newest first, each with Restore. Restore puts the item back
 * where it was (strip recents, sidebar) without opening it; a session also brings back its archived project.
 */
const projectText = (p: Project): string => `${p.name} ${p.path}`;
const sessionText = (x: Session): string => x.title;

export function ArchiveSettings() {
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  const data = useAsync(() => loadArchived(client), []);
  const [restored, setRestored] = useState<ReadonlySet<string>>(new Set());
  const projects = (data.data?.projects ?? []).filter((p) => !restored.has(p.id));
  const sessions = (data.data?.sessions ?? []).filter((s) => !restored.has(s.id));
  // ticket 76: hundreds of archived items: capped with "Show all N", and a filter past LIST_CAPS.filterOver.
  const projectList = useCappedList(projects, { cap: LIST_CAPS.archive, text: projectText });
  const chatList = useCappedList(sessions, { cap: LIST_CAPS.archive, text: sessionText });
  const names = data.data?.names ?? {};
  const hide = (...ids: string[]) => setRestored((r) => new Set([...r, ...ids]));
  const fail = (what: string) => (e: unknown) => toast({ title: `Couldn't restore ${what}`, description: e instanceof Error ? e.message : String(e), tone: 'error' });

  const restoreProject = (p: Project) => client.call('project.unarchive', { projectId: p.id }).then((next) => {
    store.setState((s) => ({ projects: { ...s.projects, [next.id]: next } }));
    hide(p.id);
    toast({ title: `Restored ${p.name}`, description: 'Back in Home and ⌘K.' });
  }, fail(p.name));
  const restoreSession = (x: Session) => client.call('session.unarchive', { sessionId: x.id }).then((next) => {
    const project = data.data?.projects.find((p) => p.id === x.projectId);
    store.setState((s) => ({
      sessions: { ...s.sessions, [next.id]: next },
      ...(project && s.projects[project.id]?.archived !== false ? { projects: { ...s.projects, [project.id]: { ...project, archived: false } } } : {}),
    }));
    hide(x.id, ...(project ? [project.id] : []));
    toast({ title: `Restored ${x.title}`, description: `Back in ${names[x.projectId] ?? 'its project'}.` });
  }, fail(x.title));

  return (
    <AsyncBoundary status={data.status} error={data.error} onRetry={data.retry} errorTitle="The archive didn't load"
      isEmpty={projects.length === 0 && sessions.length === 0} skeleton={<SkeletonList rows={3} label="Loading the archive" />}
      empty={<EmptyState compact icon={ArchiveIcon} title="Nothing archived" description="Archived projects and chats show up here." />}>
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Projects</h2>
          <div className="rounded-xl border border-border bg-card">
            {projectList.filterable ? <ListFilter className="m-2" value={projectList.query} onChange={projectList.setQuery} label="Filter archived projects" /> : null}
            {projects.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">No archived projects</p> : (
              <ul aria-label="Archived projects">
                {projectList.shown.map((p) => (
                  <li key={p.id} className={rowClass}>
                    <FolderClosed aria-hidden className="size-icon shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{p.name}</p>
                      <p className="truncate text-xs text-muted-foreground" title={p.path}>{p.path}</p>
                    </div>
                    {p.kind === 'sandbox' ? <Badge>Quick chat</Badge> : null}
                    <Button size="sm" variant="outline" aria-label={`Restore ${p.name}`} onClick={() => void restoreProject(p)}>Restore</Button>
                  </li>
                ))}
              </ul>
            )}
            {projectList.query && projectList.matching === 0 ? <p role="status" className="px-4 py-3 text-sm text-muted-foreground">No archived projects match “{projectList.query.trim()}”.</p> : null}
            <ShowAllButton list={projectList} noun="projects" />
          </div>
        </section>
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">Chats</h2>
          <div className="rounded-xl border border-border bg-card">
            {chatList.filterable ? <ListFilter className="m-2" value={chatList.query} onChange={chatList.setQuery} label="Filter archived chats" /> : null}
            {sessions.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">No archived chats</p> : (
              <ul aria-label="Archived chats">
                {chatList.shown.map((x) => (
                  <li key={x.id} className={rowClass}>
                    <MessageSquare aria-hidden className="size-icon shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{x.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{names[x.projectId] ?? 'Unknown project'} · {formatAge(now - x.lastEventAt)}</p>
                    </div>
                    <Button size="sm" variant="outline" aria-label={`Restore ${x.title}`} onClick={() => void restoreSession(x)}>Restore</Button>
                  </li>
                ))}
              </ul>
            )}
            {chatList.query && chatList.matching === 0 ? <p role="status" className="px-4 py-3 text-sm text-muted-foreground">No archived chats match “{chatList.query.trim()}”.</p> : null}
            <ShowAllButton list={chatList} noun="chats" />
          </div>
        </section>
      </div>
    </AsyncBoundary>
  );
}
