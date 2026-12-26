import { ARCHIVE_PAGE, GLOSSARY } from '#config';
import { useCallback, useMemo } from 'react';
import type { Project } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { isQuickChat, projectLabel } from '../store/selectors';
import { toast } from '../ui';
import { type ArchiveEntry, buildArchive, chatsInArchivedProjects } from './entries';

type Client = ReturnType<typeof useClient>;

export interface ArchiveData { entries: ArchiveEntry[]; /** Chats that are out of sight because their project is archived. */ inArchivedProjects: ArchiveEntry[]; idleDays: number }

/** ticket 174: every archived project and chat (the host hides them from every other list), plus the idle-sweep setting. */
export async function loadArchive(client: Client): Promise<ArchiveData> {
  const [projects, sessions, settings] = await Promise.all([
    client.call('project.list', { includeArchived: true }),
    client.call('session.list', { includeArchived: true }),
    client.call('settings.get', {}).catch(() => null),
  ]);
  return { entries: buildArchive(projects, sessions), inArchivedProjects: chatsInArchivedProjects(projects, sessions), idleDays: settings?.sandboxCleanupDays ?? 0 };
}

/** The archive, reloaded whenever something is archived, restored or deleted (`archiveRev`). */
export function useArchive() {
  const client = useClient();
  const rev = useIdx((s) => s.archiveRev);
  return useAsync(() => loadArchive(client), [client, rev]);
}

/** Restore / delete, shared by the Archive page and ⌘K. Restore puts it back in its project and lists; it opens nothing. */
export function useArchiveOps() {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const bump = useCallback(() => store.setState((s) => ({ archiveRev: s.archiveRev + 1 })), [store]);

  const restore = useCallback(async (entries: readonly ArchiveEntry[], opts: { open?: boolean } = {}): Promise<ArchiveEntry[]> => {
    const done: ArchiveEntry[] = [];
    let failure: unknown = null;
    // ticket 1973: restoring a chat also brings its archived project back; say which.
    const hidden = entries.some((e) => e.kind === 'session') ? await client.call('project.list', { includeArchived: true }).then((all) => all.filter((p) => p.archived && !isQuickChat(p)), () => [] as Project[]) : [];
    for (const e of entries) {
      try {
        if (e.kind === 'project') {
          const next = await client.call('project.unarchive', { projectId: e.id });
          store.setState((s) => ({ projects: { ...s.projects, [next.id]: next } }));
        } else {
          const next = await client.call('session.unarchive', { sessionId: e.id });
          store.setState((s) => ({ sessions: { ...s.sessions, [next.id]: next } }));
        }
        done.push(e);
      } catch (err) {
        failure = err;
      }
    }
    if (done.length > 0) {
      // The host brings a chat's archived project back with it, and a restored project's chats are listed again: refresh both.
      const [projects, sessions] = await Promise.all([client.call('project.list', {}).catch(() => [] as Project[]), client.call('session.list', {}).catch(() => [])]);
      store.setState((s) => ({
        projects: { ...s.projects, ...Object.fromEntries(projects.map((p) => [p.id, p])) },
        sessions: { ...s.sessions, ...Object.fromEntries(sessions.map((x) => [x.id, x])) },
      }));
      bump();
      const first = done[0]!;
      const open = () => void actions.openChat(first.projectId, first.kind === 'session' ? first.id : undefined);
      const back = hidden.filter((p) => done.some((e) => e.kind === 'session' && e.projectId === p.id)).map(projectLabel);
      if (opts.open) open();
      else {
        toast({
          title: done.length === 1 ? `Restored “${first.title}”` : `Restored ${done.length} items`,
          description: back.length > 0 ? ARCHIVE_PAGE.projectsBack(back)
            : done.length === 1 && first.session?.fromProject ? ARCHIVE_PAGE.restoredWithProject(first.session.fromProject)
            : done.length === 1 ? `Back in ${first.kind === 'session' ? first.where : first.group === 'Chats' ? GLOSSARY.chats : first.group}, where it was.` : 'Back where they were.',
          tone: 'success', action: { label: 'Open', onClick: open },
        });
      }
    }
    if (failure !== null) {
      const failed = entries.length - done.length;
      toast({ title: failed === 1 ? "Couldn't restore it" : `Couldn't restore ${failed} items`, description: errorMessage(failure), tone: 'error' });
    }
    return done;
  }, [client, store, actions, bump]);

  /** Delete: projects and sandboxes only (the host refuses anything not archived). ticket 655: their chats stay in the Archive. */
  const remove = useCallback(async (project: Project): Promise<boolean> => {
    try {
      await client.call('project.delete', { projectId: project.id });
      bump();
      toast({ title: `Deleted “${projectLabel(project)}”`, description: ARCHIVE_PAGE.chatsKept, tone: 'success' });
      return true;
    } catch (e) {
      toast({ title: `Couldn't delete “${projectLabel(project)}”`, description: errorMessage(e), tone: 'error' });
      return false;
    }
  }, [client, bump]);

  return useMemo(() => ({ restore, remove }), [restore, remove]);
}
