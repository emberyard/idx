import { PROJECTS_PAGE, RENDERER } from '#config';
import { ArrowLeft, BookOpen, GitBranch } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { worstRisk, glyphOfRisk } from '../chat/risk';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { ChatMark } from '../sidebar/marks';
import { useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { glyphFor } from '../sidebar/status';
import { useActions, useIdx } from '../store/context';
import { useWaitingChats } from '../store/useWaiting';
import { useTryHideRev } from '../compare/tryHide';
import { isRunning, projectChats, projectLabel, sessionLabel } from '../store/selectors';
import { Button, MiddleText, Row, Tooltip, Truncate, TruncatePath } from '../ui';
import { CliMark } from '../ui/CliMark';
import { shortPath } from '../browse/Browser';

const P = PROJECTS_PAGE.page;

/**
 * ticket 1259 round 2: one project's page. Its name and what it is, one button that starts a new chat in it (the new chat's box holds the
 * draft, attachments and agent choice), its chats (newest first, with their status marks) and one
 * link to what its agents are told. ticket 1950: scheduled work is on the Usage page and in the command search, finished work on the Inbox.
 */
export function ProjectPage({ projectId, onBack, onAllChats }: { projectId: string; /** Narrow window: the page replaces the list, with a way back. */ onBack?: (() => void) | undefined; onAllChats(): void }) {
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const project = useIdx((s) => s.projects[projectId]);
  const card = useIdx((s) => s.projectCards[projectId]);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const permissions = useIdx((s) => s.permissions);
  // What waits on you comes from the one Needs you source, never from a chat's own status.
  const waiting = useWaitingChats();
  const waitingIds = useMemo(() => new Set(waiting.map((w) => w.sessionId)), [waiting]);
  const chatAgents = useIdx((s) => s.chatAgents);
  const hideRev = useTryHideRev();
  const chats = useMemo(() => projectChats({ sessions, pendingArchive }, projectId), [sessions, pendingArchive, projectId, hideRev]);
  // No row changes place while the pointer or the keyboard is in the list, as in the sidebar.
  const listRef = useRef<HTMLElement>(null);
  const held = useSidebarHold(listRef);
  const order = useStableOrder(chats.map((c) => c.id), projectId, { holding: held, newOnTop: true });
  const byId = new Map(chats.map((c) => [c.id, c]));
  const shown = order.flatMap((id) => byId.get(id) ?? []).slice(0, P.chatsMax);
  if (!project) return null;
  const name = projectLabel(project);
  const branch = card && card.computedAt !== null && card.git ? card.branch : null;
  return (
    <article aria-label={name} data-testid="project-page" data-project-page={projectId} className="@container flex min-w-0 flex-col gap-8">
      <header className="flex min-w-0 flex-col gap-2">
        {onBack ? (
          <Button size="sm" variant="quiet" data-testid="projects-chats-back" onClick={onBack} className="-ml-3 self-start text-muted-foreground"><ArrowLeft aria-hidden />{PROJECTS_PAGE.backToProjects}</Button>
        ) : null}
        <h2 className="flex min-w-0 items-center gap-2.5 section-title">
          <PlaceIcon project={project} className="size-icon-lg shrink-0 text-muted-foreground" />
          <Truncate text={name} />
          <SandboxBadge project={project} />
        </h2>
        {card?.description ? <p data-project-description className="max-w-prose text-pretty type-ui text-muted-foreground">{card.description}</p> : null}
        <p className="flex min-w-0 items-center gap-1.5 type-meta text-subtle-foreground">
          <Tooltip bare label={project.path}><span aria-description={project.path} className="flex min-w-0"><TruncatePath path={shortPath(project.path)} className="pointer-events-none type-meta text-subtle-foreground" /></span></Tooltip>
          {branch ? <><span aria-hidden>·</span><GitBranch aria-hidden className="size-icon-sm shrink-0" /><MiddleText text={branch} className="min-w-0 shrink" /></> : null}
        </p>
      </header>

      {/* ticket 2005: one plain button. It was drawn as the message box and could not be typed in. No key: the New chat keys start a chat elsewhere. */}
      <Button variant="primary" size="md" data-testid="projects-detail-new-chat" onClick={() => void actions.newChatInProject(projectId)} className="max-w-full self-start">
        <span className="truncate">{PROJECTS_PAGE.detailNewChat(name)}</span>
      </Button>

      <section ref={listRef} aria-label={P.chats} data-project-chats className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center gap-2">
          <h3 className="mr-auto flex items-baseline gap-2 card-title text-foreground">{P.chats}{chats.length > 0 ? <span className="font-normal tabular-nums text-muted-foreground">{chats.length}</span> : null}</h3>
          <Button size="sm" variant="quiet" data-testid="project-memory" onClick={() => actions.openMemory('project', projectId)} className="-mr-2 text-muted-foreground"><BookOpen aria-hidden />{PROJECTS_PAGE.detailRules}</Button>
        </div>
        {chats.length === 0 ? <p className="type-meta text-muted-foreground">{P.noChats}</p> : (
          <ul className="-mx-2 flex flex-col">
            {shown.map((c) => {
              const busy = waitingIds.has(c.id) ? 'needs_you' : isRunning({ chatAgents }, c) ? 'working' : null;
              const worst = busy === 'needs_you' ? worstRisk(permissions[c.id]) : null;
              const base = busy === 'needs_you' ? glyphFor('needs_you') : busy === 'working' ? { ...glyphFor('working'), kind: 'running' as const } : glyphFor(c.status, false, c.lastError);
              const g = worst ? { ...base, kind: glyphOfRisk(worst) } : base;
              const at = c.lastActivityAt ?? c.lastEventAt;
              return (
                <li key={c.id}>
                  <Row variant="list" size="md" title={sessionLabel(c)} onClick={() => void actions.openChat(projectId, c.id)}
                    leading={<ChatMark kind={g.kind} label={g.label} {...(g.hollow ? { hollow: true } : {})} />}
                    meta={<span className="flex items-center gap-2"><CliMark session={c} surface="panel" /><span className="type-caption tabular-nums text-muted-foreground">{formatAge(Math.max(0, now - at))}</span></span>}
                    controlProps={{ 'data-project-chat': c.id }} />
                </li>
              );
            })}
          </ul>
        )}
        {chats.length > shown.length ? <Button size="sm" variant="quiet" data-testid="project-all-chats" onClick={onAllChats} className="-ml-3 self-start">{P.allChats(chats.length)}</Button> : null}
      </section>
    </article>
  );
}
