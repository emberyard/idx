import { SUBAGENT_BOARD, UNITS } from '#config';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { Row, StatusGlyph } from '../ui';
import { CliMark } from '../ui/CliMark';
import { rowElapsedMs, type RowState, type SubagentRow } from './rows';

/** ticket 1495: a running row counts whole minutes (the board redraws once a minute), never a frozen "0s". */
const MINUTE_MS = UNITS.secondMs * UNITS.secondsPerMinute;
export const runningTime = (ms: number): string => (ms < MINUTE_MS ? SUBAGENT_BOARD.copy.underAMinute : formatDuration(Math.floor(ms / MINUTE_MS) * MINUTE_MS).replace(/ 0s$/, ''));

const GLYPH: Record<RowState, 'running' | 'done' | 'error' | 'idle'> = { running: 'running', done: 'done', failed: 'error', stopped: 'idle' };

/**
 * ticket 704: one sub-agent or background job: state glyph, name and role, the CLI mark, state word, elapsed time, and its last line beneath.
 * Calm: ink only; red only for a failure, never amber (amber is for what needs you). The whole line is one button when it can open something.
 */
export function SubagentLine({ row, session, now, surface = 'sidebar', onOpen, indent = '' }: {
  row: SubagentRow; session: Pick<Session, 'kind' | 'profileId' | 'model'>; now: number; surface?: 'sidebar' | 'panel'; onOpen?: (() => void) | undefined; indent?: string;
}) {
  const ms = rowElapsedMs(row, now);
  const state = SUBAGENT_BOARD.copy.states[row.state];
  const failed = row.state === 'failed';
  return (
    <Row
      size={row.role ? 'lg' : 'sm'} title={row.name} titleData={{ 'data-sub-name': '' }} {...(row.role ? { description: row.role } : {})}
      leading={<StatusGlyph kind={GLYPH[row.state]} label={state} />}
      meta={<><CliMark session={session} always size="sm" surface={surface} /> <span data-sub-state className={cn(failed && 'text-error-foreground')}>{state}{ms !== null ? ` \u00b7 ${row.state === 'running' ? runningTime(ms) : formatDuration(ms)}` : ''}</span></>}
      {...(onOpen ? { onClick: onOpen } : {})} className={indent}
      rootProps={{ 'data-sub-row': row.key, 'data-sub-state-id': row.state }}>
      {row.lastLine ? <span data-sub-last className={cn('block truncate pl-8 type-meta', failed ? 'text-error-foreground' : 'text-muted-foreground')}>{row.lastLine}</span> : null}
    </Row>
  );
}
