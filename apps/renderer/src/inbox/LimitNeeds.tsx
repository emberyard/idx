import { agentAccountName, CLI_MARK, LIMIT_CARD, LIMIT_REACHED, WORDS } from '#config';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import type { ReactNode } from 'react';
import { limitTextReset, useChatLimit, whenText } from '../accounts/limit';
import { useRoomyAccount } from '../accounts/LimitReached';
import { useSwitchFlow } from '../accounts/SwitchAccount';
import { forkTargets } from '../chat/ForkToCli';
import { switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { useActions, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Tooltip } from '../ui';
import { Joined, RowKind, RowLine } from './InboxRow';

/**
 * ticket 1328, 2035: the Inbox row of a chat stopped at a usage limit. It is not a failure: the row says Limit reached, who, and when it resets (the
 * account's own report, else the time the agent's sentence named), with the one way on the card in the chat puts first: another account of the same
 * agent that has room, else another agent, else a look at the chat.
 */
export function LimitNeeds({ sessionId, projectId, lastError, look, onLook, render }: { sessionId: string; projectId: string; lastError: string | null | undefined; look: string; onLook(): void; render(line: ReactNode, answer: ReactNode): ReactNode }) {
  const actions = useActions();
  const { reach, account, now } = useChatLimit(sessionId);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const profiles = useIdx((s) => s.profiles);
  const card = useLab(LIMIT_CARD.labId).allows();
  const { roomy, left } = useRoomyAccount(sessionId, account, now);
  const flow = useSwitchFlow(sessionId);
  const at = reach?.resetsAt ?? limitTextReset(lastError, now);
  const cli = CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? '';
  const line = (
    <RowLine testId="home-ask">
      <Joined parts={[<RowKind key="k" icon="clock" word={LIMIT_REACHED.copy.inboxChip} />, account ? agentAccountName(cli, account.label, ' · ') : cli,
        at !== undefined ? LIMIT_VIEW.copy.resets(whenText(at, now)).replace(/^R/, 'r') : LIMIT_VIEW.copy.resetsUnknown.replace(/^R/, 'r')]} />
    </RowLine>
  );
  // Another agent has an account that can take the chat (the card's own rule): one press opens the chat with the picker on its agents.
  const elsewhere = card && kind !== undefined && forkTargets(profiles).some((p) => p.provider !== kind);
  const answer = roomy ? <Button size="sm" variant="secondary" look="card" className={look} data-testid="inbox-limit-account" onClick={() => flow.ask(roomy.profile)}>{WORDS.limit.continueWith(roomy.short ?? roomy.label, left)}</Button>
    : elsewhere ? <Tooltip label={LIMIT_CARD.copy.continueTip}><Button size="sm" variant="secondary" look="card" className={look} data-testid="inbox-limit-switch"
        onClick={() => void Promise.resolve(actions.openChat(projectId, sessionId)).then(() => useSwitcher.getState().open(switcherScope(sessionId, null), 'rail'))}>{LIMIT_CARD.copy.continueElsewhere}</Button></Tooltip>
    : <Button size="sm" variant="secondary" look="card" className={look} data-testid="home-answer" onClick={onLook}>{WORDS.inbox.look}</Button>;
  return <>{render(line, answer)}{flow.dialogs}</>;
}
