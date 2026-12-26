import { HOME_PAGE } from '@idx/protocol/config-home';
import { CLI_MARK, WORDS } from '#config';
import { memo } from 'react';
import { useChatRoster } from '../agentruns/useRoster';
import { isUnresolvedModelId, modelLabel } from '../composer/models';
import { ranWords } from '../lib/format';
import { RowMark } from '../sidebar/marks';
import { useIdx, useIdxStore } from '../store/context';
import { Tooltip } from '../ui';
import { agentOfSession } from '../ui/CliMark';
import type { WorkingRow as WorkingModel } from './inboxModel';
import { InboxRow, rowTitle, usePlace } from './InboxRow';
import { liveStepOf } from './liveStep';

const L = HOME_PAGE.copy.list;

/** The agent and model a chat runs on, as the CLI reported them; the model is left out when it is not reported (never a raw id). */
function useAgentModel(session: Pick<WorkingModel['session'], 'kind' | 'profileId' | 'model'>): string | null {
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const agent = agentOfSession(session, profiles);
  if (!agent) return null;
  const effective = session.model ?? profiles.find((p) => p.id === session.profileId)?.model ?? null;
  const model = !effective || isUnresolvedModelId(effective, models) ? null : modelLabel(effective, models);
  return L.agentModel(CLI_MARK.names[agent], model);
}

/**
 * A chat at work, in one line: its name and how long. What it is doing now, where, on which agent and with how many helpers is the title's hover
 * text. No timer of its own: `now` comes from the group's shared clock, and the live step is read at that tick, so a streamed word draws nothing.
 */
export const WorkingRow = memo(function WorkingRow({ row, now, selected, onPick }: { row: WorkingModel; now: number; selected: boolean; onPick(sessionId: string, key: boolean): void }) {
  const store = useIdxStore();
  const { session } = row;
  const place = usePlace(row.projectId);
  const agentModel = useAgentModel(session);
  const { counts } = useChatRoster(session.id);
  // A chat kept working only by programs it started has no turn: those programs are named.
  const doing = row.agentsOnly ? row.agents.map((a) => a.name).join(' · ') : liveStepOf(store.getState(), session.id, now);
  return (
    <li data-testid="inbox-working-row" data-session={session.id} data-active={selected || undefined}>
      <InboxRow testId="home-working-line" sessionId={session.id} mark={<RowMark kind="running" label={WORDS.state.working} />} title={rowTitle(session)} selected={selected}
        hover={[rowTitle(session), doing, counts.helpers > 0 ? L.helpers(counts.helpers) : null, place, agentModel].filter(Boolean).join(' · ')}
        end={<Tooltip bare label={row.exact ? '' : L.sinceActivity}><span data-testid="row-elapsed">{ranWords(Math.max(0, now - row.startedAt))}</span></Tooltip>} onPick={(key) => onPick(session.id, key)} />
    </li>
  );
});
