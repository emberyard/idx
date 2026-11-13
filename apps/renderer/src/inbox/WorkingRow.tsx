import { HOME_PAGE } from '@idx/protocol/config-home';
import { Square } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatAge, formatElapsed } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { placeOf, sessionLabel } from '../store/selectors';
import { IconButton, Row, StatusGlyph, Tooltip } from '../ui';
import { CliMark } from '../ui/CliMark';
import { liveStepOf } from './liveStep';
import { quietMs, type WorkingRow as WorkingModel } from './inboxModel';

const C = HOME_PAGE.copy;

/**
 * One line, no timer of its own: `now` comes from the column's shared clock. The live step is read from the store at that tick (never
 * subscribed to), so a streamed word does not redraw anything. ticket 1179: the elapsed time is "4m 07s" under ten minutes and "16m" after (nothing
 * ticks every second on a long run); Stop sits OVER the elapsed time on hover, so the figure keeps the column's right edge.
 */
export const WorkingRow = memo(function WorkingRow({ row, now, active, narrow, onStop }: { row: WorkingModel; now: number; active: boolean; narrow: boolean; onStop(sessionId: string): void }) {
  const actions = useActions();
  const store = useIdxStore();
  const { session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const step = liveStepOf(store.getState(), session.id, now);
  const silent = narrow ? null : quietMs(lastSignal(session.id), now);
  // ticket 1183 (R2-26): amber means "waits on you", so silence is ink. It is said once, as "No output 6m", and only past the stuck threshold.
  const quiet = silent !== null && silent >= HOME_PAGE.quietAmberMs ? silent : null;
  const elapsed = formatElapsed(Math.max(0, now - row.startedAt));
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <li ref={root} data-testid="inbox-working-row" data-session={session.id} data-active={active || undefined}>
      <Row variant="list" size="md" selected={active} onClick={() => void actions.openChat(row.projectId, session.id)}
        title={sessionLabel(session)} leading={<StatusGlyph kind="running" label={C.working} />}
        controlProps={{ 'data-testid': 'row-title', 'aria-description': placeOf(project) }}
        meta={
          <span className="flex items-center gap-3">
            {step ? <span data-testid="row-step" className="max-w-64 truncate type-meta text-muted-foreground">{step}</span> : null}
            <CliMark session={session} surface="panel" />
            {quiet !== null ? <span data-testid="row-quiet" className="shrink-0 type-caption tabular-nums text-foreground">{C.quiet(formatAge(quiet))}</span> : null}
            {row.exact ? <span data-testid="row-elapsed" className="type-caption tabular-nums text-muted-foreground transition-quick group-hover/row:opacity-0 group-has-[[data-row-stop]:focus-visible]/row:opacity-0">{C.elapsed(elapsed)}</span> : <Tooltip label="Since the last activity"><span data-testid="row-elapsed" className="type-caption tabular-nums text-muted-foreground transition-quick group-hover/row:opacity-0 group-has-[[data-row-stop]:focus-visible]/row:opacity-0">{C.elapsed(elapsed)}</span></Tooltip>}
          </span>
        }
        trailing={
          <Tooltip label={C.stop}>
            <IconButton size="xs" label={C.stop} data-testid="row-stop" data-row-stop onClick={() => onStop(session.id)}><Square aria-hidden /></IconButton>
          </Tooltip>
        } />
    </li>
  );
});
