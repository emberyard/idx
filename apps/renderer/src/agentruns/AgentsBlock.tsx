import { AGENT_RUNS } from '#config';
import { ChevronRight } from 'lucide-react';
import { memo, useState } from 'react';
import type { AgentItem } from '../details/agentFacts';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { Button, Row } from '../ui';
import { showAgentRun, showAllAgents } from './agentsMemory';
import { BlockRow } from './RunRows';
import { useRunsOf } from './useRuns';

/**
 * The agents one reply started, as ONE quiet block in the chat: a header that counts them by state, a row for each that is not done, and the done
 * ones folded into "n done". A row opens that run in the Agents group; Open all opens the group on its list. No outline: a faint fill and hairlines.
 */
function AgentsBlockImpl({ items, sessionId }: { items: readonly AgentItem[]; sessionId: string }) {
  const actions = useActions();
  const session = useIdx((s) => s.sessions[sessionId]);
  const { runs, counts } = useRunsOf(sessionId, items);
  const active = runs.filter((r) => r.state !== 'done');
  const done = runs.filter((r) => r.state === 'done');
  // A finished helper says what it came back with (its result line) without a click; only a long list folds.
  const [open, setOpen] = useState(() => done.length <= AGENT_RUNS.doneShownUpTo);
  // ticket 1495: the done count is said once. With working runs it is the "n done" fold row (not also in the header); with every run done the
  // header itself is the fold ("1 agent · 1 done" then "1 done" said it twice).
  const allDone = active.length === 0 && done.length > 0;
  const head = AGENT_RUNS.header(allDone ? counts : { ...counts, done: 0 });
  const openRun = (id: string) => () => showAgentRun(actions, sessionId, id);
  return (
    <section data-agents-block={runs.length} aria-label={AGENT_RUNS.name} className="min-w-0 overflow-hidden rounded-xl bg-overlay-hover py-1">
      <div className="flex min-h-8 items-center gap-2 px-3.5 type-meta text-muted-foreground">
        {allDone ? (
          <Button look="text" variant="quiet" size="sm" data-agents-done-fold aria-expanded={open} aria-label={AGENT_RUNS.doneFoldLabel(done.length, open)} onClick={() => setOpen((v) => !v)} className="min-w-0 justify-start gap-1">
            <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 transition-quick', open && 'rotate-90')} />
            <span data-agents-header className="min-w-0 truncate"><span className="font-medium text-foreground">{head.lead}</span>{head.rest ? ` · ${head.rest}` : ''}</span>
          </Button>
        ) : (
          <span data-agents-header className="min-w-0 truncate"><span className="font-medium text-foreground">{head.lead}</span>{head.rest ? ` · ${head.rest}` : ''}</span>
        )}
        <Button variant="quiet" size="sm" className="ml-auto shrink-0" data-agents-open-all onClick={() => showAllAgents(actions, sessionId)}>{AGENT_RUNS.openAll}</Button>
      </div>
      {active.map((r) => <BlockRow key={r.id} run={r} session={session} onOpen={openRun(r.id)} />)}
      {allDone && open ? done.map((r) => <BlockRow key={r.id} run={r} session={session} onOpen={openRun(r.id)} />) : null}
      {done.length > 0 && !allDone ? (
        <>
          <Row size="sm" title={AGENT_RUNS.doneFold(done.length)} onClick={() => setOpen((v) => !v)}
            leading={<ChevronRight aria-hidden className={cn('transition-quick', open && 'rotate-90')} />}
            controlProps={{ 'aria-expanded': open, 'aria-label': AGENT_RUNS.doneFoldLabel(done.length, open), 'data-agents-done-fold': '', className: 'pl-3.5' }} />
          {open ? done.map((r) => <BlockRow key={r.id} run={r} session={session} onOpen={openRun(r.id)} />) : null}
        </>
      ) : null}
    </section>
  );
}
export const AgentsBlock = memo(AgentsBlockImpl);
