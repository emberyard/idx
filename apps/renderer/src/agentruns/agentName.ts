import { AGENT_CHOICE_LABEL } from '#config';
import { latestUsage } from '../chat/usage';
import { modelLabel } from '../composer/models';
import { useIdx } from '../store/context';
import { agentOfSession } from '../ui/CliMark';

/** "Claude Fable 5.2": the agent and its model on one line; a model that already starts with the agent's name ("Gemini 4 Neon") is not said twice. */
export const agentLine = (agent: string, model: string | null | undefined): string => (!model ? agent : model.toLowerCase().startsWith(agent.toLowerCase()) ? model : `${agent} ${model}`);

/** The agent and model a chat answers with now: the latest reply's own model, else the chat's pick. Sub-agents run on the same agent. */
export function useChatAgentLine(sessionId: string | null): string | null {
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const model = useIdx((s) => (sessionId ? latestUsage(s.messages[sessionId] ?? [])?.model ?? s.sessions[sessionId]?.model ?? null : null));
  if (!session || session.kind === 'shell') return null;
  const key = agentOfSession(session, profiles) ?? session.kind;
  const name = (AGENT_CHOICE_LABEL as Record<string, string>)[key] ?? key;
  return agentLine(name, model ? modelLabel(model, models) : null);
}
