import { CLI_MARK } from '#config';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Row } from '../ui';
import { agentOfSession } from '../ui/CliMark';
import { LEADING, RowAgentMark, RowMark } from '../sidebar/marks';
import { ROW_NESTED } from '../sidebar/geometry';
import { type ChildStatus, nestDot, useNestFold } from '../sidebar/nest';
import { NestList, NestToggle } from '../sidebar/NestRows';
import { laneNeeds, laneState, showTry, triesFor, currentTryId, useTryHideRev, type TryRow } from './tryHide';

const C = TRY_N_WAYS.copy;

/** A run's row name: its agent, numbered only when the same agent runs more than once in this try. */
export function laneNames(lanes: readonly Pick<Session, 'kind' | 'profileId'>[], profiles: Parameters<typeof agentOfSession>[1]): string[] {
  const names = lanes.map((x) => (CLI_MARK.names as Record<string, string>)[agentOfSession(x, profiles) ?? x.kind] ?? x.kind);
  const total = new Map<string, number>();
  for (const n of names) total.set(n, (total.get(n) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((n) => {
    if ((total.get(n) ?? 0) < 2) return n;
    const k = (seen.get(n) ?? 0) + 1;
    seen.set(n, k);
    return C.laneNumbered(n, k);
  });
}

/** One run of a try, under the try's row: named by its agent, opens that run's chat. */
function LaneRow({ session, name, selected }: { session: Session; name: string; selected: boolean }) {
  const actions = useActions();
  const state = laneState(session);
  const mark = state === 'quiet' ? null : state === 'working' ? 'running' : state;
  const word = mark === 'needs' ? C.laneNeeds : mark === 'failed' ? C.laneFailed : C.laneWorking;
  return (
    <Row
      variant="list" size="md" title={name} selected={selected} trailingOnHover={false}
      leading={<RowAgentMark session={session} />}
      meta={mark ? <RowMark kind={mark} label={word} /> : undefined}
      onClick={() => { void actions.openChat(session.projectId, session.id); }}
      rootProps={{ 'data-try-lane': session.id }}
      controlProps={{ className: cn(ROW_NESTED, LEADING, 'gap-0', selected ? '[&_[data-row-title]]:text-sidebar-foreground' : '[&_[data-row-title]]:text-sidebar-muted-foreground'), 'aria-label': C.laneOpen(name) }}
    />
  );
}

function TryRowItem({ row, nested, projectId }: { row: TryRow; nested: boolean; projectId: string }) {
  const actions = useActions();
  const sessions = useIdx((s) => s.sessions);
  const profiles = useIdx((s) => s.profiles);
  const pending = useIdx((s) => s.pendingArchive);
  const onChat = useIdx((s) => s.activeProjectId === projectId && s.view === 'chat');
  const frontChat = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const openTry = currentTryId();
  const lanes = row.laneSessionIds.flatMap((id) => { const x = sessions[id]; return x && !x.archived && !pending[id] ? [x] : []; });
  const statuses: ChildStatus[] = lanes.map(laneState);
  // ticket 1329: runs fold under the try (tree rows only); folded, the try carries the one mark of its runs.
  const tree = nested && lanes.length > 0;
  const fold = useNestFold(row.id, statuses);
  const open = tree && fold.open;
  const dot = open ? null : (nestDot(statuses) ?? (laneNeeds(row, sessions) ? 'needs' : null));
  const names = laneNames(lanes, profiles);
  return (
    <>
    <Row
      variant="list"
      size="sm"
      title={row.task}
      titleFull={row.task}
      selected={onChat && openTry === row.id}
      trailingOnHover={false}
      leading={dot ? <RowMark kind={dot} label={dot === 'needs' ? C.laneNeeds : C.laneFailed} /> : <span className="size-dot-state" />}
      meta={<span data-try-ways className="text-xs tabular-nums text-sidebar-subtle-foreground">{C.ways(row.lanes)}</span>}
      onClick={() => { showTry(row.id); void actions.openProject(projectId); }}
      rootProps={{ 'data-try-row': row.id, 'data-nest-dot': dot ?? undefined }}
      {...(nested ? { controlProps: { className: ROW_NESTED } } : {})}
    >
      {tree ? <NestToggle small parentId={row.id} open={open} label={open ? C.lanesHide(lanes.length) : C.lanesShow(lanes.length)} onToggle={() => fold.set(!open)} /> : null}
    </Row>
    {/* After the row, not inside it: a hover on a run is not a hover on its try. */}
    {open ? (
      <NestList parentId={row.id} label={C.lanesLabel(row.task)}>
        {lanes.map((x, i) => <LaneRow key={x.id} session={x} name={names[i] ?? x.title} selected={onChat && openTry === null && frontChat === x.id} />)}
      </NestList>
    ) : null}
    </>
  );
}

/**
 * One sidebar row for a whole try, under its project. Its runs fold under it (ticket 1329): the try's row opens the compare page, a run's row
 * opens that run's chat. The count uses the same quiet figures as a project's chat count.
 */
export function TryRows({ projectId, nested = true }: { projectId: string; nested?: boolean }) {
  useTryHideRev();
  const rows = triesFor(projectId);
  if (rows.length === 0) return null;
  return <>{rows.map((row) => <TryRowItem key={row.id} row={row} nested={nested} projectId={projectId} />)}</>;
}
