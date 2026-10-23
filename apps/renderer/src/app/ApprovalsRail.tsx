import { CHECKLIST, ELICITATION, LAYOUT, NEEDS_YOU, RENDERER, STOPPED_ASK } from '#config';
import { MessageCircleQuestion, ShieldAlert } from 'lucide-react';
import { useMemo } from 'react';
import type { Permission, Session } from '../host/rpc';
import { toolSummary } from '../chat/tools';
import { useStoppedChat } from '../chat/stoppedAsk';
import { chatTasks } from '../chat/timeline';
import { chatChecklist } from '../chat/checklist';
import { formatAge, plural } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { projectSessions, sessionLabel } from '../store/selectors';
import { Badge, Button, DropdownMenu, type MenuEntry, StatusGlyph, Truncate } from '../ui';
import { cn } from '../lib/cn';
import { CliMark } from '../ui/CliMark';

/** A request the rail can answer in place: a plain tool permission. Questions and plans need their chat's full card. */
const answerable = (p: Permission): boolean => p.elicitation === undefined && p.isQuestion !== true && p.tool !== 'AskUserQuestion' && p.tool !== 'ExitPlanMode';

export interface RailEntry { session: Session; permissions: Permission[] }

/** The project's chats waiting on you (oldest request first), and the ones busy right now. */
export function useRailEntries(projectId: string | null): { waiting: RailEntry[]; working: Session[] } {
  const sessions = useIdx((s) => s.sessions);
  const permissions = useIdx((s) => s.permissions);
  const hidden = useIdx((s) => s.pendingArchive);
  return useMemo(() => {
    const mine = projectId ? projectSessions(sessions, projectId).filter((x) => !x.archived && !hidden[x.id]) : [];
    const waiting = mine
      .map((session) => ({ session, permissions: permissions[session.id] ?? [] }))
      .filter((e) => e.permissions.length > 0)
      .sort((a, b) => (a.permissions[0]?.ts ?? 0) - (b.permissions[0]?.ts ?? 0));
    const waitingIds = new Set(waiting.map((e) => e.session.id));
    const working = mine.filter((x) => x.status === 'working' && !waitingIds.has(x.id)).sort((a, b) => b.lastEventAt - a.lastEventAt);
    return { waiting, working };
  }, [projectId, sessions, permissions, hidden]);
}

/** How many requests wait on you in this project's chats (the sheet button's badge). */
export const railCount = (waiting: readonly RailEntry[]): number => waiting.reduce((n, e) => n + e.permissions.length, 0);

/**
 * ticket 217: the approvals and activity rail beside the chat columns (`LAYOUT.columns.railWidth`). Every request waiting in
 * the project, whichever column it is in, with Allow once and Deny at the same place in every row, so nobody has to look
 * across the columns for what needs them; below it, the chats that are working. A row names its chat first and answers by
 * request id, so a click can never answer another chat. Questions and plans open their chat (they need the whole card).
 * Narrower windows have no rail: the same list is the "Needs you" sheet in the focused column's header.
 */
export function ApprovalsRail({ projectId }: { projectId: string }) {
  const { waiting, working } = useRailEntries(projectId);
  const total = railCount(waiting);
  return (
    <aside aria-label="Approvals and activity" data-testid="approvals-rail" style={{ width: LAYOUT.columns.railWidth }} className="flex shrink-0 flex-col border-l border-border bg-background">
      <h2 className="flex h-row-slim shrink-0 items-center gap-2 border-b border-border px-3 text-sm font-medium text-foreground">
        <span className="flex-1">Needs you</span>
        {total > 0 ? <Badge tone="warning">{total}</Badge> : null}
      </h2>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <RailBody waiting={waiting} working={working} />
      </div>
    </aside>
  );
}

/** The list itself (the rail's body, and the sheet's). */
export function RailBody({ waiting, working, compact = false }: { waiting: readonly RailEntry[]; working: readonly Session[]; compact?: boolean }) {
  const now = useNow(RENDERER.ageTickMs);
  return (
    <div className={cn('flex flex-col gap-3 p-3', compact && 'p-2')}>
      {waiting.length === 0 ? <p className="text-sm text-muted-foreground">{NEEDS_YOU.nothing}</p> : null}
      {waiting.map((e) => <WaitingChat key={e.session.id} entry={e} now={now} />)}
      {working.length > 0 ? (
        <section aria-label="Working" className="flex flex-col gap-1">
          <h3 className="px-1 text-xs font-medium text-muted-foreground">Working</h3>
          {working.map((x) => <WorkingRow key={x.id} session={x} />)}
        </section>
      ) : null}
    </div>
  );
}

function WorkingRow({ session }: { session: Session }) {
  const actions = useActions();
  const activity = useIdx((s) => s.activity[session.id]);
  // ticket 200: what runs behind this chat (subagents, shells, monitors), counted from its task rows; the whole list is in the chat's header.
  const messages = useIdx((s) => s.messages[session.id]);
  const running = useMemo(() => (messages ? chatTasks(messages).filter((t) => t.status === 'running').length : 0), [messages]);
  // ticket 243: the item of the agent's own checklist it is on now, with how far along it is.
  const checklist = useMemo(() => (messages ? chatChecklist(messages) : null), [messages]);
  const now = checklist?.current ? `${checklist.current.activeText ?? checklist.current.text} (${CHECKLIST.count(checklist.done, checklist.items.length)})` : null;
  const detail = activity?.kind === 'compacting' ? 'Compacting the conversation' : activity?.kind === 'retry' ? `Retrying (${activity.attempt}/${activity.maxRetries})` : now ? CHECKLIST.working(now) : running > 0 ? `Working · ${plural(running, 'task')} running` : 'Working';
  return (
    <button type="button" onClick={() => actions.showChat(session.id)} aria-label={`Show ${sessionLabel(session)}`}
      className="flex min-h-row-slim min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <StatusGlyph kind="working" label="Working" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <Truncate text={sessionLabel(session)} className="min-w-0 flex-1 text-sm font-medium text-foreground" />
          <CliMark session={session} className="border-border text-subtle-foreground" />
        </span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}

function WaitingChat({ entry, now }: { entry: RailEntry; now: number }) {
  const actions = useActions();
  const { session, permissions } = entry;
  return (
    <section aria-label={`${NEEDS_YOU.label}: ${sessionLabel(session)}`} data-rail-chat={session.id} className="flex flex-col gap-2 rounded-xl border border-warning-border bg-warning-surface p-3">
      <button type="button" onClick={() => actions.showChat(session.id)} aria-label={`Show ${sessionLabel(session)}`}
        className="flex min-w-0 items-center gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <StatusGlyph kind="approval" label={NEEDS_YOU.label} />
        <Truncate text={sessionLabel(session)} className="min-w-0 flex-1 text-sm font-medium text-warning-foreground" />
        <CliMark session={session} className="border-warning-border text-warning-foreground" />
        <span className="shrink-0 text-xs tabular-nums text-warning-foreground">{formatAge(now - (permissions[0]?.ts ?? now))}</span>
      </button>
      {permissions.map((p) => <RailRequest key={p.id} permission={p} />)}
    </section>
  );
}

function RailRequest({ permission }: { permission: Permission }) {
  const actions = useActions();
  const can = answerable(permission);
  const { stopped, resuming } = useStoppedChat(permission.sessionId);
  const Icon = can ? ShieldAlert : MessageCircleQuestion;
  const summary = permission.elicitation ? permission.elicitation.message : toolSummary(permission.tool, permission.input);
  const title = permission.elicitation ? ELICITATION.copy.needsYou(permission.elicitation.serverName) : permission.title ?? (can ? `Allow ${permission.displayName ?? permission.tool}?` : permission.tool === 'ExitPlanMode' ? 'A plan to approve' : 'A question for you');
  return (
    <div role="group" aria-label={title} data-rail-request={permission.id} className="flex flex-col gap-1.5">
      <p className="flex min-w-0 items-center gap-1.5 text-sm text-foreground"><Icon aria-hidden className="size-icon-sm shrink-0 text-warning-foreground" /><span className="min-w-0 truncate">{title}</span></p>
      {summary ? <p className="line-clamp-3 font-mono text-code-inline wrap-anywhere text-muted-foreground" title={summary}>{summary}</p> : null}
      {can ? (
        // Same two buttons, same order, in every row (the chat card: Allow once, then Deny).
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={resuming} onClick={() => void actions.answerPermission(permission.sessionId, permission.id, 'allow')}>{stopped ? STOPPED_ASK.copy.allow : 'Allow once'}</Button>
          <Button size="sm" variant="ghost" disabled={resuming} onClick={() => void actions.answerPermission(permission.sessionId, permission.id, 'deny')}>{stopped ? STOPPED_ASK.copy.deny : 'Deny'}</Button>
        </div>
      ) : (
        <div className="flex"><Button size="sm" variant="outline" onClick={() => actions.showChat(permission.sessionId)}>{stopped ? STOPPED_ASK.copy.railOpen : 'Open chat to answer'}</Button></div>
      )}
    </div>
  );
}

/**
 * ticket 217: with no room for the rail, the same requests are one button away: "Needs you (n)" in the focused column's header
 * opens the list; choosing a chat brings it into view (its own column when there is room), where its card answers.
 * Nothing waiting = no button.
 */
export function NeedsYouSheet({ projectId, className }: { projectId: string; className?: string | undefined }) {
  const { waiting } = useRailEntries(projectId);
  const actions = useActions();
  const total = railCount(waiting);
  if (total === 0) return null;
  const entries: MenuEntry[] = waiting.flatMap((e): MenuEntry[] => e.permissions.slice(0, 1).map((p) => ({
    kind: 'item', id: e.session.id, label: sessionLabel(e.session), icon: ShieldAlert,
    description: `${p.elicitation ? ELICITATION.copy.needsYou(p.elicitation.serverName) : p.title ?? `Allow ${p.displayName ?? p.tool}?`}${e.permissions.length > 1 ? ` (+${e.permissions.length - 1})` : ''}`,
    onSelect: () => actions.showChat(e.session.id),
  })));
  return (
    <DropdownMenu label="Needs you" align="end" entries={entries}
      trigger={(p) => (
        <Button {...p} size="xs" variant="ghost-muted" data-testid="needs-you-sheet" className={cn('shrink-0 gap-1 text-warning-foreground', className)}>
          <ShieldAlert aria-hidden />Needs you<Badge tone="warning">{total}</Badge>
        </Button>
      )} />
  );
}
