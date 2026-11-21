import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { useActions, useIdx } from '../store/context';
import { Row } from '../ui';
import { RowMark } from '../sidebar/marks';
import { ROW_NESTED } from '../sidebar/geometry';
import { laneNeeds, showTry, triesFor, currentTryId, useTryHideRev } from './tryHide';

const C = TRY_N_WAYS.copy;

/**
 * One sidebar row for a whole try, under its project. The lane chats are not rows.
 * The count uses the same quiet figures as a project's chat count.
 */
export function TryRows({ projectId, nested = true }: { projectId: string; nested?: boolean }) {
  useTryHideRev();
  const rows = triesFor(projectId);
  const sessions = useIdx((s) => s.sessions);
  const actions = useActions();
  const active = useIdx((s) => s.activeProjectId === projectId && s.view === 'chat');
  const open = currentTryId();
  if (rows.length === 0) return null;
  return (
    <>
      {rows.map((row) => {
        const needs = laneNeeds(row, sessions);
        return (
          <Row
            key={row.id}
            variant="list"
            size="sm"
            title={row.task}
            titleFull={row.task}
            selected={active && open === row.id}
            trailingOnHover={false}
            leading={needs ? <RowMark kind="needs" label="Needs you" /> : <span className="size-dot-state" />}
            meta={<span data-try-ways className="text-xs tabular-nums text-sidebar-subtle-foreground">{C.ways(row.lanes)}</span>}
            onClick={() => { showTry(row.id); void actions.openProject(projectId); }}
            rootProps={{ 'data-try-row': row.id }}
            {...(nested ? { controlProps: { className: ROW_NESTED } } : {})}
          />
        );
      })}
    </>
  );
}
