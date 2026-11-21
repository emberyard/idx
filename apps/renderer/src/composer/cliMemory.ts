import { LAST_USED, type AgentChoice } from '#config';
import { forgetChatOptions } from './chatOptionsPrefs';
import { forgetModels } from './modelPrefs';
import { forgetMode, type ModeAgent } from '../store/modes';
import { usePrefs } from '../theme/prefs';

/** CLIs that keep their own model and option keys. Claude uses the plain keys. */
const AGENT_PROVIDER: Record<ModeAgent, string | undefined> = {
  claude: undefined, gemini: 'gemini', grok: 'grok', cursor: 'cursor', kimi: 'kimi', opencode: 'opencode', dsh: 'dsh', acp: 'acp',
};

/** Ticket 1126: one control per CLI. Clears remembered model, mode, effort and account. Trust and Settings pins stay. */
export function resetCliMemory(agent: ModeAgent): void {
  const prefs = usePrefs.getState();
  const { [agent]: _gone, ...lastProfileByCli } = prefs.lastProfileByCli;
  forgetMode(agent);
  forgetModels(AGENT_PROVIDER[agent]);
  forgetChatOptions(AGENT_PROVIDER[agent]);
  const next = usePrefs.getState();
  next.update({
    lastProfileByCli: lastProfileByCli as Partial<Record<AgentChoice, string>>,
    ...(agent === 'claude' ? { lastModel: null } : {}),
  });
}

export const cliMemoryCopy = LAST_USED;
