import { keysFor, RENDERER } from '#config';
import { FolderInput, MessageSquareDashed, Settings, SquarePen } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadSessions } from '../store/hydrate';
import { groupSessions, projectSessions } from '../store/selectors';
import { AsyncBoundary, Badge, EmptyState, IconButton, SkeletonList, Tooltip, Truncate } from '../ui';
import { SessionGroup } from './SessionGroup';

export function Sidebar({ rail }: { rail?: ReactNode }) {
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const sessions = useIdx((s) => s.sessions);
  const load = useIdx((s) => (projectId ? s.sessionsLoad[projectId] : undefined));
  const activeId = useIdx((s) => (projectId ? s.activeSessionByProject[projectId] ?? null : null));
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.clockTickMs * 30);
  const hidden = useIdx((s) => s.pendingArchive);
  const groups = useMemo(
    () => groupSessions(projectId ? projectSessions(sessions, projectId).filter((x) => !hidden[x.id]) : [], now, RENDERER.settleAfterMs),
    [sessions, projectId, now, hidden],
  );
  const total = groups.needsYou.length + groups.working.length + groups.idle.length + groups.settled.length;
  const select = (id: string) => projectId && actions.selectSession(projectId, id);
  const footer = (
    <footer className="flex h-control items-center px-2 pb-2">
      <Tooltip label="Settings" keys={keysFor('settings.open')}>
        <IconButton label="Settings" size="sm" variant="ghost-muted" onClick={() => actions.openSettings()}><Settings /></IconButton>
      </Tooltip>
    </footer>
  );
  // Home (no project in front): only what waits on you, across every project. Recents live on Home itself.
  if (!projectId) {
    return (
      <nav aria-label="Sessions" data-home className="surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
        {rail}
        <div className="min-h-0 flex-1" />
        {footer}
      </nav>
    );
  }
  return (
    <nav aria-label="Sessions" className="surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex h-control items-center gap-2 px-3 pt-2">
        <Truncate text={project?.name ?? ''} className="flex-1 text-sm font-medium" />
        {project?.kind === 'sandbox' ? (
          <>
            <Badge>Sandbox</Badge>
            <Tooltip label="Promote to folder…">
              <IconButton label="Promote to folder…" size="sm" variant="ghost-muted" onClick={() => void actions.promoteProject(project.id)}>
                <FolderInput />
              </IconButton>
            </Tooltip>
          </>
        ) : null}
        <Tooltip label="New session" keys={keysFor('session.new')}>
          <IconButton label="New session" size="sm" variant="ghost-muted" onClick={() => void actions.newSession()}>
            <SquarePen />
          </IconButton>
        </Tooltip>
      </div>
      {rail}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <AsyncBoundary
          status={load?.status ?? 'idle'}
          error={load?.error}
          isEmpty={total === 0}
          onRetry={() => void loadSessions(client, store, projectId)}
          errorTitle="Sessions didn't load"
          skeleton={<SkeletonList rows={4} label="Loading sessions" />}
          empty={<EmptyState compact icon={MessageSquareDashed} title="No sessions in this project" description="Type in the composer or press ⌘T." />}
        >
          <div className="flex flex-col gap-2">
            <SessionGroup label="Needs you" sessions={groups.needsYou} activeId={activeId} now={now} onSelect={select} />
            <SessionGroup label="Working" sessions={groups.working} activeId={activeId} now={now} onSelect={select} />
            <SessionGroup label="Idle" sessions={groups.idle} activeId={activeId} now={now} onSelect={select} />
            <SessionGroup label="Settled" sessions={groups.settled} defaultOpen={false} slim activeId={activeId} now={now} onSelect={select} />
          </div>
        </AsyncBoundary>
      </div>
      {footer}
    </nav>
  );
}
