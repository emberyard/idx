import { APP_MEMORY, keysFor, PROJECTS_PAGE, RENDERER } from '#config';
import { ArrowLeft, ArrowUp, BookOpen, CheckCheck, Clock, GitBranch, NotebookPen, Paperclip } from 'lucide-react';
import { useMemo } from 'react';
import { worstRisk, glyphOfRisk } from '../chat/risk';
import { DoneRow } from '../inbox/DoneRow';
import { doneRows } from '../inbox/inboxModel';
import { useDoneToday } from '../inbox/useDoneToday';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { PlaceIcon, SandboxBadge } from '../shell/PlaceIcon';
import { ChatMark } from '../sidebar/marks';
import { glyphFor } from '../sidebar/status';
import { useActions, useClient, useIdx } from '../store/context';
import { useWaitingChats } from '../store/useWaiting';
import { useTryHideRev } from '../compare/tryHide';
import { projectChats, projectLabel, sessionLabel } from '../store/selectors';
import { Button, EmptyState, Kbd, MiddleText, Row, Tooltip, Truncate, TruncatePath } from '../ui';
import { CliMark } from '../ui/CliMark';
import { shortPath } from '../browse/Browser';
import { CopyInclude } from './CopyInclude';

const P = PROJECTS_PAGE.page;

/**
 * ticket 1259 round 2: one project's page. Its name and what it is, a message box that starts a new chat in it (a press opens the new chat with
 * the real box focused, so the draft, attachments and agent choice live in one place), its chats (newest first, with their status marks), and
 * beside them what the project already has: its rules and memory, its scheduled work and what finished today. Plain sections, no boxes.
 */
export function ProjectPage({ projectId, onBack, onAllChats }: { projectId: string; /** Narrow window: the page replaces the list, with a way back. */ onBack?: (() => void) | undefined; onAllChats(): void }) {
  const actions = useActions();
  const client = useClient();
  const now = useNow(RENDERER.ageTickMs);
  const project = useIdx((s) => s.projects[projectId]);
  const card = useIdx((s) => s.projectCards[projectId]);
  const sessions = useIdx((s) => s.sessions);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const permissions = useIdx((s) => s.permissions);
  const attention = useIdx((s) => s.attention);
  // What waits on you comes from the one Needs you source, never from a chat's own status.
  const waiting = useWaitingChats();
  const waitingIds = useMemo(() => new Set(waiting.map((w) => w.sessionId)), [waiting]);
  const hideRev = useTryHideRev();
  const chats = useMemo(() => projectChats({ sessions, pendingArchive }, projectId), [sessions, pendingArchive, projectId, hideRev]);
  const shown = chats.slice(0, P.chatsMax);
  const schedule = useAsync(() => client.call('schedule.list', {}), [client]);
  const scheduled = useAsync(() => client.call('schedules.list', {}), [client]);
  // Both kinds of scheduled work: jobs the agent made in a chat, and the app's own schedules that are not paused.
  const jobs = [
    ...(schedule.data?.items ?? []).filter((x) => x.projectId === projectId).map((x) => ({ key: x.job.key, prompt: x.job.prompt })),
    ...(scheduled.data?.items ?? []).filter((x) => x.projectId === projectId && !x.paused && x.nextAt !== null).map((x) => ({ key: x.id, prompt: x.prompt })),
  ];
  const done = useDoneToday();
  const results = useMemo(() => doneRows(done.results.filter((r) => r.projectId === projectId), { sessions, projects: project ? { [projectId]: project } : {}, pendingArchive, attention, busy: new Set(), queued: new Set(), away: new Set() }),
    [done.results, projectId, sessions, project, pendingArchive, attention]);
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

      {/* The box looks and sits like the New chat page's; pressing it opens the new chat in this project with the real box focused. */}
      <div className="composer-surface flex flex-col gap-1 border border-border px-2 pt-2 pb-2">
        <Button variant="quiet" size="md" data-testid="projects-detail-new-chat" aria-label={PROJECTS_PAGE.detailNewChat(name)} onClick={() => void actions.newChatInProject(projectId)}
          className="w-full justify-start font-normal text-muted-foreground">
          {PROJECTS_PAGE.detailNewChat(name)}
        </Button>
        <span aria-hidden className="flex items-center justify-between px-2 text-muted-foreground">
          <Paperclip className="size-icon" />
          <span className="flex items-center gap-2"><Kbd keys={keysFor('chat.new')} size="sm" /><span className="grid size-7 place-items-center rounded-full bg-overlay-hover"><ArrowUp className="size-icon-sm" /></span></span>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-x-12 gap-y-8 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <section aria-label={P.chats} data-project-chats className="flex min-w-0 flex-col gap-2">
          <h3 className="flex items-baseline gap-2 card-title text-foreground">{P.chats}{chats.length > 0 ? <span className="font-normal tabular-nums text-muted-foreground">{chats.length}</span> : null}</h3>
          {chats.length === 0 ? <p className="type-meta text-muted-foreground">{P.noChats}</p> : (
            <ul className="-mx-2 flex flex-col">
              {shown.map((c) => {
                const busy = waitingIds.has(c.id) ? 'needs_you' : c.status === 'working' ? 'working' : null;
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

        <aside aria-label={P.about} className="flex min-w-0 flex-col">
          <Fact icon={NotebookPen} label={PROJECTS_PAGE.detailRules} note={P.rulesNote} action={P.open} onAction={() => actions.openSettings('rules')} />
          <Fact icon={BookOpen} label={APP_MEMORY.copy.pageTitle} note={APP_MEMORY.copy.projectHelp} action={P.open} onAction={() => actions.openMemory('project')} />
          <CopyInclude projectId={projectId} />
          <Fact icon={Clock} label={PROJECTS_PAGE.detailScheduled} note={jobs.length > 0 ? P.scheduledCount(jobs.length) : P.scheduledNone} action={P.open} onAction={() => actions.openActivity()} />
          {jobs.slice(0, 3).map((j) => (
            <Tooltip key={j.key} bare label={j.prompt}><p className="truncate pb-2 pl-7 type-meta text-muted-foreground">{j.prompt}</p></Tooltip>
          ))}
          <div className="flex flex-col gap-1 border-t border-border pt-3">
            <h3 className="card-title text-foreground">{P.results}</h3>
            {results.length === 0 ? <EmptyState compact icon={CheckCheck} title={P.noResults} /> : (
              <ul className="-mx-2 flex flex-col">{results.slice(0, 4).map((r) => <DoneRow key={r.session.id} row={r} now={now} active={false} />)}</ul>
            )}
          </div>
        </aside>
      </div>
    </article>
  );
}

/** One line of what the project has: an icon, the word, a quiet note, and a text action at the right (the reference's "Instructions · Add"). */
function Fact({ icon: Icon, label, note, action, onAction }: { icon: typeof Clock; label: string; note: string; action: string; onAction(): void }) {
  return (
    <div className="flex min-w-0 items-center gap-3 border-t border-border py-3 first:border-t-0 first:pt-0">
      <Icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="type-ui text-foreground">{label}</span>
        <span className="truncate type-caption text-subtle-foreground">{note}</span>
      </span>
      <Tooltip label={`${action}: ${label}`}>
        <Button size="sm" variant="quiet" onClick={onAction} className={cn('-mr-2 text-muted-foreground')}>{action}</Button>
      </Tooltip>
    </div>
  );
}

