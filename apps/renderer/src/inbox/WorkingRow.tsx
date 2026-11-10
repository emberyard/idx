import { HOME_PAGE } from '@idx/protocol/config-home';
import { Square } from 'lucide-react';
import { memo, useEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { lastSignal } from '../store/liveSignal';
import { placeOf, sessionLabel } from '../store/selectors';
import { IconButton, StatusGlyph, Truncate } from '../ui';
import { CliMark } from '../ui/CliMark';
import { liveStepOf } from './liveStep';
import { quietMs, type WorkingRow as Row } from './inboxModel';

const C = HOME_PAGE.copy;

/**
 * One line, no timer of its own: `now` comes from the column's shared clock. The live step is read from the store at that tick (never
 * subscribed to), so a streamed word does not redraw anything.
 */
export const WorkingRow = memo(function WorkingRow({ row, now, active, narrow, onStop }: { row: Row; now: number; active: boolean; narrow: boolean; onStop(sessionId: string): void }) {
  const actions = useActions();
  const store = useIdxStore();
  const { session } = row;
  const project = useIdx((s) => s.projects[row.projectId]);
  const step = liveStepOf(store.getState(), session.id, now);
  const quiet = narrow ? null : quietMs(lastSignal(session.id), now);
  const amber = quiet !== null && quiet >= HOME_PAGE.quietAmberMs;
  const elapsed = formatDuration(Math.max(0, now - row.startedAt));
  const root = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) root.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <li ref={root} data-testid="inbox-working-row" data-session={session.id} data-active={active || undefined}
      className={cn('group/row flex h-9 min-w-0 items-center gap-2 rounded-md border px-2 transition-quick hover:bg-hover', active ? 'border-ring' : 'border-transparent')}>
      <span className="flex size-icon shrink-0 items-center justify-center"><StatusGlyph kind="running" label={C.working} /></span>
      <button type="button" data-testid="row-title" onClick={() => void actions.openChat(row.projectId, session.id)} title={`${sessionLabel(session)}\n${placeOf(project)}`}
        className="flex min-w-0 shrink items-center gap-2 text-left text-sm text-foreground focus-visible:outline-none focus-visible:underline">
        <Truncate text={sessionLabel(session)} className="min-w-0" />
        <CliMark session={session} surface="panel" />
      </button>
      {step ? <span data-testid="row-step" className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={step}>{step}</span> : <span className="flex-1" />}
      {quiet !== null ? <span data-testid="row-quiet" className={cn('shrink-0 text-xs tabular-nums', amber ? 'text-attn-needs-foreground' : 'text-muted-foreground')}>{C.quiet(formatDuration(quiet))}</span> : null}
      <span data-testid="row-elapsed" className="shrink-0 text-xs tabular-nums text-muted-foreground" title={row.exact ? undefined : 'Since the last activity'}>{C.elapsed(elapsed)}</span>
      <IconButton size="xs" label={C.stop} data-testid="row-stop" onClick={() => onStop(session.id)}
        className="shrink-0 opacity-0 transition-quick group-hover/row:opacity-100 focus-visible:opacity-100"><Square aria-hidden /></IconButton>
    </li>
  );
});
