import { LIMIT_CARD, LIMIT_REACHED } from '#config';
import { ArrowRightLeft } from 'lucide-react';
import { limitTextReset, useChatLimit, whenText } from '../accounts/limit';
import { forkTargets } from '../chat/ForkToCli';
import { switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { useActions, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Tooltip } from '../ui';

const C = LIMIT_REACHED.copy;

/**
 * ticket 1328: the inbox card of a chat stopped at a usage limit. It is not a failure: the card says Limit reached, when it resets (the account's
 * own report, else the time the agent's sentence named), and offers the same Switch agent as the banner in the chat.
 */
export function LimitLine({ sessionId, lastError }: { sessionId: string; lastError: string | null | undefined }) {
  const { reach, now } = useChatLimit(sessionId);
  const at = reach?.resetsAt ?? limitTextReset(lastError, now);
  return <p data-testid="row-ask" data-limit-line className="line-clamp-2 text-sm text-foreground">{C.inboxLine(at !== undefined ? whenText(at, now) : null)}</p>;
}

/** Another agent has an account that can take the chat (the banner's own rule), so the card can offer the hand-off. */
export function useCanSwitchAgent(sessionId: string): boolean {
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const profiles = useIdx((s) => s.profiles);
  const card = useLab(LIMIT_CARD.labId).allows();
  return card && kind !== undefined && forkTargets(profiles).some((p) => p.provider !== kind);
}

/** Opens the chat with the agent picker already open on its agents: one press from the inbox to carrying on elsewhere. */
export function LimitSwitch({ sessionId, projectId, primary }: { sessionId: string; projectId: string; primary: boolean }) {
  const actions = useActions();
  const go = (): void => {
    void Promise.resolve(actions.openChat(projectId, sessionId)).then(() => useSwitcher.getState().open(switcherScope(sessionId, null), 'rail'));
  };
  return (
    <Tooltip label={LIMIT_CARD.copy.continueTip}>
      <Button size="sm" variant={primary ? 'primary' : 'secondary'} data-testid="inbox-limit-switch" onClick={go}><ArrowRightLeft />{LIMIT_CARD.copy.continueElsewhere}</Button>
    </Tooltip>
  );
}
