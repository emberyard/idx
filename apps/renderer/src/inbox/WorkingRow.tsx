import { HOME_PAGE } from '@idx/protocol/config-home';
import { Square } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatAge, formatElapsed } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { placeOf, sessionLabel } from '../store/selectors';
import { IconButton, StatusGlyph, Tooltip, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { liveStepOf } from './liveStep';
import { quietMs, type WorkingRow as Row } from './inboxModel';

const C = HOME_PAGE.copy;

/**
 * One line, no timer of its own: `now` comes from the column's shared clock. The live step is read from the store at that tick (never
 * subscribed to), so a streamed word does not redraw anything. ticket 1179: the elapsed time is "4m 07s" under ten minutes and "16m" after (nothing
 * ticks every second on a long run); Stop sits OVER the elapsed time on hover, so the figure keeps the column's right edge.
 */
export const WorkingRow = memo(function WorkingRow({ row, now, active, narrow, onStop }: { row: Row; now: number; active: boolean; narrow: boolean; onStop(sessionId: string): void }) {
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
    <li ref={root} data-testid="inbox-working-row" data-session={session.id} data-active={active || undefined}
      className={cn('group/row relative flex h-8 min-w-0 items-center gap-2 pr-4 pl-5 transition-quick hover:bg-overlay-hover', active && 'bg-overlay-selected')}>
      <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind="running" label={C.working} /></span>
      <button type="button" data-testid="row-title" onClick={() => void actions.openChat(row.projectId, session.id)} title={`${sessionLabel(session)}\n${placeOf(project)}`}
        className="flex min-w-0 shrink-[3] items-center gap-2 text-left text-sm text-foreground focus-ring-inset">
        <Truncate text={sessionLabel(session)} className="min-w-0" />
        <CliMark session={session} surface="panel" />
      </button>
      {step ? <span data-testid="row-step" className="min-w-0 max-w-[60%] shrink-0 truncate type-meta text-muted-foreground" title={step}>{step}</span> : null}
      <span className="flex-1" />
      {quiet !== null ? <span data-testid="row-quiet" className="shrink-0 type-caption tabular-nums text-foreground">{C.quiet(formatAge(quiet))}</span> : null}
      <span className="relative flex shrink-0 items-center justify-end">
        <span data-testid="row-elapsed" className="type-caption tabular-nums text-muted-foreground transition-quick group-hover/row:opacity-0 group-has-[[data-row-stop]:focus-visible]/row:opacity-0" title={row.exact ? undefined : 'Since the last activity'}>{C.elapsed(elapsed)}</span>
        <Tooltip label={C.stop} className="absolute right-0">
          <IconButton size="xs" label={C.stop} data-testid="row-stop" data-row-stop onClick={() => onStop(session.id)}
            className="opacity-0 transition-quick group-hover/row:opacity-100 focus-visible:opacity-100"><Square aria-hidden /></IconButton>
        </Tooltip>
      </span>
    </li>
  );
});
