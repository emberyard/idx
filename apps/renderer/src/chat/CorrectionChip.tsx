import { MODELS } from '#config';
import { CORRECT_COURSE } from '@idx/protocol/config-correct-course';
import { correctionPlan, correctionState, isCorrection } from '@idx/protocol/config-correct-course';
import { useIdx } from '../store/context';
import { Tooltip } from '../ui';

/**
 * ticket 507: the delivery state of a sent correction (Queued, Seen, Applied), beside the bubble. It reads only what the window
 * already holds: the row's queued / delivered flags and whether the agent produced anything after it. Shown only for a message
 * that starts with the correction brief, so an ordinary message is untouched.
 */
export function CorrectionChip({ sessionId, messageId, text, queued, seen }: { sessionId: string; messageId: string; text: string; queued: boolean; seen: boolean }) {
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const workedAfter = useIdx((s) => {
    const list = s.messages[sessionId];
    if (!list) return false;
    const at = list.findIndex((m) => m.id === messageId);
    return at >= 0 && list.slice(at + 1).some((m) => (m.role === 'assistant' || m.role === 'tool') && m.queued !== true);
  });
  if (!isCorrection(text)) return null;
  const state = correctionState({ queued, seen, agentWorkedAfter: workedAfter });
  const name = kind && Object.hasOwn(MODELS.providerLabel, kind) ? MODELS.providerLabel[kind as keyof typeof MODELS.providerLabel] : 'The agent';
  const plan = correctionPlan(kind);
  const title = state === 'queued' ? CORRECT_COURSE.stateTitle.queued(name, plan.ok ? plan.plan.when : '')
    : state === 'seen' ? CORRECT_COURSE.stateTitle.seen(name) : CORRECT_COURSE.stateTitle.applied(name);
  return (
    <Tooltip label={title}>
      <span data-correction-state={state} aria-description={title} className="text-xs text-muted-foreground">
        {CORRECT_COURSE.state[state].label}
      </span>
    </Tooltip>
  );
}
