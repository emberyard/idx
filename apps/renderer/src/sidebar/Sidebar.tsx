import { keysFor, RENDERER } from '#config';
import { MessageSquareDashed, Settings, SquarePen } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadSessions } from '../store/hydrate';
import { groupSessions, projectSessions } from '../store/selectors';
import { AsyncBoundary, EmptyState, IconButton, SkeletonList, Tooltip, Truncate } from '../ui';
import { SessionGroup } from './SessionGroup';
import { ChatsList } from './ChatsList';
import { WindowsTip } from './WindowsTip';

export function Sidebar({ rail }: { rail?: ReactNode }) {
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const sessions = useIdx((s) => s.sessions);
  const load = useIdx((s) => (projectId ? s.sessionsLoad[projectId] : undefined));
  const activeId = useIdx((s) => (projectId ? s.activeSessionByProject[projectId] ?? null : null));
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.ageTickMs);
  const hidden = useIdx((s) => s.pendingArchive);
  const groups = useMemo(
    () => groupSessions(projectId ? projectSessions(sessions, projectId).filter((x) => !hidden[x.id]) : [], now, RENDERER.settleAfterMs),
    [sessions, projectId, now, hidden],
  );
  const total = groups.needsYou.length + groups.working.length + groups.idle.length + groups.settled.length;
  const select = (id: string) => projectId && actions.selectSession(projectId, id);
  const footer = (
    <>
    <WindowsTip />
    <footer className="flex h-control items-center px-2 pb-2">
      <Tooltip label="Settings" keys={keysFor('settings.open')}>
        <IconButton label="Settings" size="sm" variant="ghost-muted" onClick={() => actions.openSettings()}><Settings /></IconButton>
      </Tooltip>
    </footer>
    </>
  );
  // Home (no project) or a quick chat in front (D1): what waits on you, then the Chats list (the chat in front is selected).
  // A quick chat with more than one session (⌘T, Fork) keeps the full session list above the Chats list.
  if (!projectId || (project?.kind === 'sandbox' && total <= 1)) {
    return (
      <nav aria-label="Sidebar" data-home={!projectId || undefined} className="surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
        {rail}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2"><ChatsList /></div>
        {footer}
      </nav>
    );
  }
  return (
    <nav aria-label="Sidebar" className="surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      {/* Labels share one left edge with the rows below (the row inset plus the row padding). */}
      <div className="flex h-control items-center gap-2 pl-4.5 pr-4.5 pt-2">
        {/* A quick chat's project name IS the chat title (already in the session header and the Chats list below). */}
        {project?.kind === 'sandbox'
          ? <span className="flex-1 text-xs font-medium text-sidebar-subtle-foreground">Chats in this quick chat</span>
          : <Truncate text={project?.name ?? ''} className="flex-1 text-sm font-medium" />}
        <Tooltip label="New chat in this project" keys={keysFor('session.new')}>
          <IconButton label="New chat in this project" size="xs" variant="ghost-muted" onClick={() => void actions.newSession()}>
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
          errorTitle="Chats didn't load"
          skeleton={<SkeletonList rows={4} label="Loading chats" />}
          empty={<EmptyState compact icon={MessageSquareDashed} title="No chats in this project yet" description="Type in the composer or press ⌘T." />}
        >
          <div className="flex flex-col gap-2">
            <SessionGroup label="Needs you" sessions={groups.needsYou} activeId={activeId} now={now} onSelect={select} />
            <SessionGroup label="Working" sessions={groups.working} activeId={activeId} now={now} onSelect={select} />
            <SessionGroup label="Idle" sessions={groups.idle} activeId={activeId} now={now} onSelect={select} />
            <SessionGroup label="Settled" sessions={groups.settled} defaultOpen={false} slim activeId={activeId} now={now} onSelect={select} />
          </div>
        </AsyncBoundary>
        {/* D1: quick chats sit under the folder's sessions, never in the strip unless pinned. */}
        <div className="mt-3 border-t border-sidebar-border pt-2"><ChatsList exclude={project?.kind === 'sandbox' ? projectId : undefined} /></div>
      </div>
      {footer}
    </nav>
  );
}
