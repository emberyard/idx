import { AGENT_RUNS } from '#config';
import type { ComponentType, ReactNode } from 'react';
import { Button, Row } from '../ui';
import { useActions } from '../store/context';
import { showAgentRun, showAllAgents } from './agentsMemory';
import { lineTone, RunDot } from './RunDot';
import { useChatRuns } from './useRuns';

/** Details: the chat's agent runs, each with its state and the word for it, and Open all. Nothing when the chat has none. */
export function RunsBlock({ sessionId, Block }: { sessionId: string; Block: ComponentType<{ id: string; title: string; action?: ReactNode; children: ReactNode }> }) {
  const actions = useActions();
  const { runs, counts } = useChatRuns(sessionId);
  if (runs.length === 0) return null;
  // The account list below already says "Agents in this chat". This block says how many, and in what state.
  const head = AGENT_RUNS.header(counts);
  const title = head.rest ? `${head.lead} · ${head.rest}` : head.lead;
  return (
    <Block id="agent-runs" title={title}
      action={<Button size="sm" variant="quiet" data-agent-runs-open-all onClick={() => showAllAgents(actions, sessionId)}>{AGENT_RUNS.details.openAll}</Button>}>
      <ul className="flex flex-col">
        {runs.map((r) => (
          <li key={r.id} data-agent-run={r.id}>
            <Row size="sm" title={r.title} leading={<RunDot state={r.state} label={r.word} />} onClick={() => showAgentRun(actions, sessionId, r.id)}
              meta={<span className={lineTone(r.state)}>{r.word === AGENT_RUNS.stoppedByRule ? AGENT_RUNS.states.stopped : r.word}</span>} controlProps={{ 'aria-label': AGENT_RUNS.openRun(r.title) }} />
          </li>
        ))}
      </ul>
    </Block>
  );
}
