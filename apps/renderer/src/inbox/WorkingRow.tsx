import { HOME_PAGE } from '@idx/protocol/config-home';
import { Square } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatElapsed, formatQuietFor } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, IconButton, Row, StatusGlyph, Tooltip } from '../ui';
import { CliMark } from '../ui/CliMark';
import { liveStepOf } from './liveStep';
import { quietMs, type WorkingRow as WorkingModel } from './inboxModel';

const C = HOME_PAGE.copy;

/**
 * One line, no timer of its own: `now` comes from the column's shared clock. The live step is read from the store at that tick (never
 * subscribed to), so a streamed word does not redraw anything. ticket 1179: the elapsed time is "4m 07s" under ten minutes and "16m" after (nothing
 * ticks every second on a long run); Stop sits OVER the elapsed time on hover, so the figure keeps the column's right edge.
 */
export const WorkingRow = memo(function WorkingRow({ row, now, active, narrow, stalled = false, onStop }: { row: WorkingModel; now: number; active: boolean; narrow: boolean; stalled?: boolean; onStop(sessionId: string): void }) {
  const actions = useActions();
  const store = useIdxStore();
  const { session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const step = stalled ? null : liveStepOf(store.getState(), session.id, now);
  const silent = narrow || stalled ? null : quietMs(lastSignal(session.id), now);
  // Silence past the stuck threshold is said once. A stalled row does not also say "Writing" or a second clock.
  const quiet = stalled ? quietMs(lastSignal(session.id), now) : silent !== null && silent >= HOME_PAGE.quietAmberMs ? silent : null;
  const elapsed = formatElapsed(Math.max(0, now - row.startedAt));
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <li ref={root} data-testid="inbox-working-row" data-session={session.id} data-stalled={stalled || undefined} data-active={active || undefined}>
      <Row variant="list" size="md" selected={active} trailingOnHover={!stalled} onClick={() => void actions.openChat(row.projectId, session.id)}
        title={sessionLabel(session)} leading={<StatusGlyph kind={stalled ? 'idle' : 'running'} label={stalled ? C.look : C.working} />}
        controlProps={{ 'data-testid': 'row-title', 'aria-description': placeOf(project) }}
        meta={
          <span className={cn('flex items-center gap-3', stalled && 'pr-16')}>
            {step ? <span data-testid="row-step" className="max-w-64 truncate type-meta text-muted-foreground">{step}</span> : null}
            <CliMark session={session} surface="panel" />
            {quiet !== null ? <span data-testid="row-quiet" className="shrink-0 type-caption tabular-nums text-foreground">{C.quiet(formatQuietFor(quiet))}</span> : null}
            {stalled ? null : <Tooltip bare label={row.exact ? '' : 'Since the last activity'}><span data-reveal-rest="" data-testid="row-elapsed" className="type-caption tabular-nums text-muted-foreground transition-quick" aria-description={row.exact ? undefined : 'Since the last activity'}>{C.elapsed(elapsed)}</span></Tooltip>}
          </span>
        }
        trailing={stalled ? (
          // N10-81-07: on a stuck row Stop is the one action, so it is a labelled button, never a bare square.
          <Button size="xs" variant="secondary" data-testid="row-stop" data-row-stop onClick={() => onStop(session.id)}><Square aria-hidden />{C.stop}</Button>
        ) : (
          <Tooltip label={C.stop}>
            <IconButton size="xs" label={C.stop} data-testid="row-stop" data-row-stop onClick={() => onStop(session.id)}><Square aria-hidden /></IconButton>
          </Tooltip>
        )} />
    </li>
  );
});
