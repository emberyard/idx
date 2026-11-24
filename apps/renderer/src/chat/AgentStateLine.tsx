import { AGENT_CHOICE_LABEL, AGENT_PRESENCE } from '#config';
import { useActions, useIdx } from '../store/context';
import { agentChoiceOf } from '../store/profiles';
import { TextLink } from '../ui';

/**
 * Ticket 1387: one plain line above the message box of a chat whose agent is switched off (or not installed on this Mac). The chat stays
 * readable; nothing is sent, so no start error shows. The link opens Agents and accounts, where the switch is.
 */
export function AgentStateLine({ profileId }: { profileId: string | null }) {
  const p = useIdx((s) => (profileId ? s.profiles.find((x) => x.id === profileId) : undefined));
  const actions = useActions();
  if (!p || p.available !== false || p.provider === 'acp') return null;
  const name = AGENT_CHOICE_LABEL[agentChoiceOf(p)];
  return (
    <p role="status" data-agent-line={p.off ? 'off' : 'missing'} className="mb-2 flex flex-wrap items-center gap-x-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
      <span>{p.off ? AGENT_PRESENCE.offLine(name) : AGENT_PRESENCE.missingLine(name)}</span>
      <TextLink onClick={() => actions.openSettings('profiles')}>{AGENT_PRESENCE.offLink}</TextLink>
    </p>
  );
}

/** Pure: the chat's agent cannot run (switched off or not installed). */
export const agentLineShown = (p: { available?: boolean | undefined; provider: string } | undefined): boolean => Boolean(p && p.available === false && p.provider !== 'acp');

/** Pure (ticket 1387): no agent can start a chat and at least one of them was switched off by the person. */
export const everyAgentOff = (profiles: readonly { available?: boolean | undefined; off?: boolean | undefined }[]): boolean =>
  profiles.length > 0 && profiles.every((p) => p.available === false) && profiles.some((p) => p.off === true);

/** New chat, when every agent is switched off: one line and the way back. Never blocks anything else on the page. */
export function AllAgentsOffLine() {
  const actions = useActions();
  return (
    <p role="status" data-all-agents-off className="mb-2 flex flex-wrap items-center gap-x-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
      <span>{AGENT_PRESENCE.allOff}</span>
      <TextLink onClick={() => actions.openSettings('profiles')}>{AGENT_PRESENCE.offLink}</TextLink>
    </p>
  );
}
