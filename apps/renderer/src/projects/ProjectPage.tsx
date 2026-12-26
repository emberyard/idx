import { PROJECTS_PAGE, RENDERER } from '#config';
import { ArrowLeft, FileText } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { worstRisk, glyphOfRisk } from '../chat/risk';
import { formatAge } from '../lib/format';
import { ProjectManageMenu } from '../browse/RowMenus';
import { useNow } from '../lib/useNow';
import { SandboxBadge } from '../shell/PlaceIcon';
import { RowAgentMark, RowMark, rowMarkKind } from '../sidebar/marks';
import { useSidebarHold, useStableOrder } from '../sidebar/stableOrder';
import { glyphFor } from '../sidebar/status';
import { useActions, useIdx } from '../store/context';
import { useWaitingChats } from '../store/useWaiting';
import { useTryHideRev } from '../compare/tryHide';
import { isRunning, isUnread, projectChats, projectLabel, sessionLabel } from '../store/selectors';
import { wholeTitle } from '../sidebar/displayedTitle';
import { NewChatIcon } from '../ui/icons';
import { InlineEdit } from '../ui/InlineEdit';
import { Button, Card, MiddleText, Row, Tooltip, Truncate, TruncatePath } from '../ui';
import { shortPath } from '../browse/Browser';

const P = PROJECTS_PAGE.page;

/**
 * ticket 1259 round 2 / 2030: one project's card. Its name and where it is; New chat in it (the new chat's box holds the draft, attachments and
 * agent choice), what its agents are told and its menu; then its chats (newest first, with their state marks) and all of them. ticket 1950: scheduled work is on the Usage page and in the command search, finished work on the Inbox.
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
  const unread = new Set(useIdx((s) => chats.filter((c) => isUnread(s, c.id)).map((c) => c.id).join(' ')).split(' '));
  const [renaming, setRenaming] = useState(false);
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
    <article aria-label={name} data-testid="project-page" data-project-page={projectId} className="@container min-w-0">
      <Card className="flex min-w-0 flex-col gap-1.5">
      {onBack ? (
        <Button size="sm" variant="quiet" data-testid="projects-chats-back" onClick={onBack} className="-ml-3 self-start text-muted-foreground"><ArrowLeft aria-hidden />{PROJECTS_PAGE.backToProjects}</Button>
      ) : null}
      {renaming ? (
        <InlineEdit value={name} label={PROJECTS_PAGE.renameLabel} className="w-full" onDone={(next) => { setRenaming(false); if (next) void actions.renameProject(projectId, next); }} />
      ) : (
        <h2 className="flex min-w-0 items-center gap-2 section-title">
          <Truncate text={name} />
          <SandboxBadge project={project} />
        </h2>
      )}
      {/* A README that only repeats the name says nothing. */}
      {card?.description && card.description !== name ? <p data-project-description className="max-w-prose text-pretty type-meta text-muted-foreground">{card.description}</p> : null}
      <p className="flex min-w-0 items-center gap-1.5 font-mono type-meta text-muted-foreground">
        <Tooltip bare label={project.path}><span aria-description={project.path} className="flex min-w-0"><TruncatePath path={shortPath(project.path)} className="pointer-events-none font-mono type-meta text-muted-foreground" /></span></Tooltip>
        {branch ? <><span aria-hidden>{'\u00b7'}</span><MiddleText text={branch} className="min-w-0 shrink" /></> : null}
      </p>

      {/* ticket 2005: one plain button. It was drawn as the message box and could not be typed in. No key: the New chat keys start a chat elsewhere. */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" data-testid="projects-detail-new-chat" aria-label={PROJECTS_PAGE.detailNewChat(name)} onClick={() => void actions.newChatInProject(projectId)}><NewChatIcon aria-hidden />{PROJECTS_PAGE.newChat}</Button>
        <Button size="sm" variant="secondary" data-testid="project-memory" onClick={() => actions.openMemory('project', projectId)}><FileText aria-hidden />{PROJECTS_PAGE.detailRules}</Button>
        <ProjectManageMenu project={project} onAllChats={onAllChats} onRename={() => setRenaming(true)} />
      </div>

      <section ref={listRef} aria-label={P.chats} data-project-chats className="mt-3 flex min-w-0 flex-col gap-2">
        <div className="flex min-h-7 items-center gap-2">
          <h3 className="mr-auto group-label project-title tabular-nums text-foreground">{P.chatsHead(chats.length)}</h3>
          {chats.length > 0 ? <Button size="sm" variant="quiet" data-testid="project-all-chats" onClick={onAllChats} className="text-muted-foreground">{P.all}</Button> : null}
        </div>
        {chats.length === 0 ? <p className="type-meta text-muted-foreground">{P.noChats}</p> : (
          <ul className="-mx-2 flex flex-col gap-0.5">
            {shown.map((c) => {
              const busy = waitingIds.has(c.id) ? 'needs_you' : isRunning({ chatAgents }, c) ? 'working' : null;
              const worst = busy === 'needs_you' ? worstRisk(permissions[c.id]) : null;
              const base = busy === 'needs_you' ? glyphFor('needs_you') : busy === 'working' ? { ...glyphFor('working'), kind: 'running' as const } : glyphFor(c.status, unread.has(c.id), c.lastError);
              const g = worst ? { ...base, kind: glyphOfRisk(worst) } : base;
              // The same marks as the sidebar row: a chat with nothing to say keeps its place empty.
              const mark = busy === null && unread.has(c.id) ? 'unread' : g.hollow ? null : rowMarkKind(g.kind);
              const at = c.lastActivityAt ?? c.lastEventAt;
              return (
                <li key={c.id}>
                  <Row variant="list" size="md" title={wholeTitle(c, sessionLabel(c))} titleLines={2} onClick={() => void actions.openChat(projectId, c.id)}
                    leading={<span className="inline-flex size-icon-status items-center justify-center">{mark ? <RowMark kind={mark} label={g.label} /> : null}</span>}
                    meta={<span className="flex items-center gap-2"><RowAgentMark session={c} /><span className="type-meta tabular-nums text-muted-foreground">{formatAge(Math.max(0, now - at))}</span></span>}
                    controlProps={{ 'data-project-chat': c.id, className: '[&_[data-row-leading]]:w-icon-status' }} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </Card>
    </article>
  );
}
