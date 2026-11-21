import { SUBAGENT_BOARD } from '#config';
import { Bot, MessageSquare } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '../host/rpc';
import { showInDetails } from '../details/useDetails';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { isTryLane, useTryHideRev } from '../compare/tryHide';
import { sessionLabel } from '../store/selectors';
import { useActions, useIdx } from '../store/context';
import { Button, EmptyState } from '../ui';
import { agentOfSession, CliMark } from '../ui/CliMark';
import { liveRows } from './rows';
import { SubagentLine } from './SubagentLine';
import { useSubagentRows } from './useSubagentRows';
import { useSubagentBoard } from './boardStore';
import { ChildrenBoard } from '../orchestration/ChildrenBoard';
import { useChatSessionId } from '../store/chatScope';

type Report = (id: string, running: number, shown: number) => void;

/** One chat's block: its name and CLI, then its rows. Nothing at all while the chat has none (a CLI that reports none is named at the foot). */
function BoardChat({ session, now, report }: { session: Session; now: number; report: Report }) {
  const { rows: all, at, running } = useSubagentRows(session.id);
  const actions = useActions();
  const rows = useMemo(() => liveRows(all, now), [all, now]);
  useEffect(() => { report(session.id, running, rows.length); }, [session.id, running, rows.length, report]);
  if (rows.length === 0) return null;
  return (
    <section data-board-chat={session.id} data-updated-at={at} className="flex min-w-0 flex-col gap-1">
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3">
        <MessageSquare aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        <h3 className="min-w-16 flex-1 truncate group-label text-muted-foreground">{sessionLabel(session)}</h3>
        <CliMark session={session} always surface="panel" />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{running > 0 ? SUBAGENT_BOARD.copy.running(running) : `updated ${formatAge(Math.max(0, now - at))}`}</span>
        <Button size="sm" variant="quiet" onClick={() => void actions.openChat(session.projectId, session.id)}>{SUBAGENT_BOARD.copy.openChat}</Button>
      </header>
      <div className="flex min-w-0 flex-col px-1">
        {rows.map((r) => (
          <SubagentLine key={r.key} row={r} session={session} now={now} surface="panel" indent="pl-2"
            onOpen={r.ref ? () => { void actions.openChat(session.projectId, session.id).then(() => { useSubagentBoard.getState().set(false); showInDetails(actions, session.id, r.ref!); }); } : undefined} />
        ))}
      </div>
    </section>
  );
}

/**
 * ticket 704: the Sub-agents board, the Details panel's other view. Every sub-agent and background job the chats open in this window reported, grouped by
 * chat, running first. Read-only and quiet: it refreshes about once a minute, opens only on a click or from ⌘K, and says "not reported" for a CLI that
 * tells the app nothing about its sub-agents rather than show an empty list.
 */
export function SubagentBoard() {
  // ticket 729: the chat in front's children (Labs ▸ Orchestration; the section renders nothing while the switch is off).
  const front = useChatSessionId();
  const now = useNow(SUBAGENT_BOARD.refreshMs);
  const sessions = useIdx((s) => s.sessions);
  const loaded = useIdx((s) => s.messagesLoad);
  const profiles = useIdx((s) => s.profiles);
  const hideRev = useTryHideRev();
  const list = useMemo(() => Object.values(sessions).filter((x) => !x.archived && x.kind !== 'shell' && !isTryLane(x.id) && loaded[x.id]?.status === 'ready'), [sessions, loaded, hideRev]);
  const [counts, setCounts] = useState<Record<string, { running: number; shown: number }>>({});
  const report = useCallback<Report>((id, running, shown) => setCounts((c) => (c[id]?.running === running && c[id]?.shown === shown ? c : { ...c, [id]: { running, shown } })), []);
  const total = list.reduce((n, x) => n + (counts[x.id]?.running ?? 0), 0);
  const shownAny = list.some((x) => (counts[x.id]?.shown ?? 0) > 0);
  // A working chat on a CLI that reports no sub-agents: named once, honestly.
  const silent = Object.values(sessions).filter((x) => !x.archived && x.kind !== 'shell' && !isTryLane(x.id)).flatMap((x) => {
    const agent = agentOfSession(x, profiles);
    return agent && !SUBAGENT_BOARD.reported[agent] && x.status === 'working' ? [{ session: x, agent }] : [];
  });
  return (
    <div data-testid="subagent-board" className="flex min-w-0 max-w-full flex-col gap-3 overflow-hidden py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3">
        <h2 className="card-title">{SUBAGENT_BOARD.copy.title}</h2>
        <span data-board-total className="text-xs tabular-nums text-muted-foreground">{SUBAGENT_BOARD.copy.running(total)}</span>
        <span className="flex-1" />
        <Button size="sm" variant="quiet" onClick={() => useSubagentBoard.getState().set(false)}>{SUBAGENT_BOARD.copy.close}</Button>
      </div>
      <p className="px-3 text-xs text-muted-foreground">{SUBAGENT_BOARD.copy.hint} {SUBAGENT_BOARD.copy.scopeNote}</p>
      {front ? <ChildrenBoard mainId={front} /> : null}
      {list.map((x) => <BoardChat key={x.id} session={x} now={now} report={report} />)}
      {!shownAny ? <EmptyState compact icon={Bot} title={SUBAGENT_BOARD.copy.none} description={SUBAGENT_BOARD.copy.noneHint} /> : null}
      {silent.length > 0 ? (
        <section data-board-not-reported className="flex flex-col gap-1 px-3">
          {silent.map(({ session, agent }) => (
            <p key={session.id} data-board-silent={session.id} className="text-xs text-muted-foreground">
              <span className="font-medium text-muted-foreground">{sessionLabel(session)}</span> {'·'} {SUBAGENT_BOARD.copy.notReported(SUBAGENT_BOARD.names[agent])}
            </p>
          ))}
        </section>
      ) : null}
    </div>
  );
}
