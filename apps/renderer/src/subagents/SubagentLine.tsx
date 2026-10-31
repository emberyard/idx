import { SUBAGENT_BOARD } from '#config';
import { Bot, SquareTerminal } from 'lucide-react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { StatusGlyph } from '../ui';
import { CliMark } from '../ui/CliMark';
import { rowElapsedMs, type RowState, type SubagentRow } from './rows';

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
  const Icon = row.kind === 'job' ? SquareTerminal : Bot;
  const muted = surface === 'sidebar' ? 'text-sidebar-subtle-foreground' : 'text-muted-foreground';
  const side = surface === 'sidebar';
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <StatusGlyph kind={GLYPH[row.state]} label={state} />
        {side ? null : <Icon aria-hidden className={cn('size-icon-sm shrink-0', muted)} />}
        <span data-sub-name title={row.name} className={cn('min-w-0 truncate text-sm', side ? 'flex-1 text-sidebar-foreground' : 'shrink-0 max-w-1/2 font-medium text-foreground')}>{row.name}</span>
        {side ? null : row.role ? <span data-sub-role className={cn('min-w-0 flex-1 truncate text-xs', muted)}>{row.role}</span> : <span className="flex-1" />}
        <CliMark session={session} always size="sm" surface={surface} />
        <span data-sub-state className={cn('shrink-0 text-xs tabular-nums', row.state === 'failed' ? 'text-error-foreground' : muted)}>{state}{ms !== null ? ` \u00b7 ${formatDuration(ms)}` : ''}</span>
      </span>
      {side && row.role ? <span data-sub-role className={cn('truncate pl-6 text-xs', muted)}>{row.role}</span> : null}
      {row.lastLine ? <span data-sub-last className={cn('truncate pl-6 text-xs', row.state === 'failed' ? 'text-error-foreground' : muted)}>{row.lastLine}</span> : null}
    </>
  );
  const cls = cn('flex min-w-0 max-w-full flex-col gap-px overflow-hidden rounded-md py-1 pr-2 text-left', indent);
  return onOpen ? (
    <button type="button" data-sub-row={row.key} data-sub-state-id={row.state} onClick={onOpen} className={cn(cls, 'w-full transition-quick hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>{body}</button>
  ) : (
    <div data-sub-row={row.key} data-sub-state-id={row.state} className={cls}>{body}</div>
  );
}
