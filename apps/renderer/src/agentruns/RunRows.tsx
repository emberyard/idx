import { AGENT_RUNS } from '#config';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Session } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens } from '../lib/format';
import { Row } from '../ui';
import { CliMark } from '../ui/CliMark';
import { lineTone, RunDot } from './RunDot';
import type { AgentRun } from './runs';

type MarkSession = Pick<Session, 'kind' | 'profileId' | 'model'>;

const time = (r: AgentRun): string => (r.ms !== null ? formatDuration(r.ms) : '');

/** The state dot and the agent's mark sit at the left edge of a row, ahead of its title; the row's own control (the kit Row) leaves them room. */
function Lead({ run, session }: { run: AgentRun; session: MarkSession | undefined }) {
  return (
    <span aria-hidden={false} className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center gap-2.5">
      <RunDot state={run.state} label={run.word} />
      {session ? <CliMark session={session} always bare size="sm" surface="panel" /> : null}
    </span>
  );
}

function Frame({ run, session, children, className }: { run: AgentRun; session: MarkSession | undefined; children: ReactNode; className?: string }) {
  return <div data-run-frame={run.id} className={cn('relative min-w-0', className)}><Lead run={run} session={session} />{children}</div>;
}

/** One run in the chat's block: state, the agent's mark, its task and the one line under it, its time, and a chevron. The whole row opens the run. */
export function BlockRow({ run, session, onOpen }: { run: AgentRun; session: MarkSession | undefined; onOpen(): void }) {
  return (
    <Frame run={run} session={session}>
      <Row size="lg" title={run.title} titleData={{ 'data-run-title': '' }} onClick={onOpen}
        note={run.line ? <span data-run-line className={cn('truncate type-meta', lineTone(run.state))}>{run.line}</span> : null}
        meta={<span className="flex items-center gap-1"><span data-run-time>{time(run)}</span><ChevronRight aria-hidden className="size-icon-sm text-subtle-foreground" /></span>}
        controlProps={{ className: 'pl-16', 'aria-label': AGENT_RUNS.openRun(run.title), 'data-run-row': run.id, 'data-run-state': run.state }} />
    </Frame>
  );
}

/** One run in the Agents list: state, mark, task, the one line, tokens and time, in columns. */
export function ListRow({ run, session, onOpen }: { run: AgentRun; session: MarkSession | undefined; onOpen(): void }) {
  return (
    <Frame run={run} session={session}>
      <Row size="lg" title={run.title} titleData={{ 'data-run-title': '' }} onClick={onOpen}
        meta={(
          <span className="flex items-center gap-3">
            <span data-run-line className={cn('w-56 truncate text-left type-meta', lineTone(run.state))}>{run.line ?? ''}</span>
            <span data-run-tokens className="w-12 text-right">{run.tokens !== null ? formatTokens(run.tokens) : ''}</span>
            <span data-run-time className="w-14 text-right">{time(run)}</span>
          </span>
        )}
        controlProps={{ className: 'pl-16', 'aria-label': AGENT_RUNS.openRun(run.title), 'data-run-row': run.id, 'data-run-state': run.state }} />
    </Frame>
  );
}
