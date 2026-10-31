import { CHAT_OPTIONS, grokContextWindow } from '#config';
import type { ChatOptions } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

/** ticket 202: effort / fast mode / output style last chosen per project (localStorage: a per-viewer convenience; failures are ignored). */
function read(): Record<string, ChatOptions> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CHAT_OPTIONS.prefsStorageKey) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    return raw as Record<string, ChatOptions>;
  } catch {
    return {};
  }
}

/** ticket 499: Grok keeps its own memory (`<project>#grok`, effort only): a Claude level such as Max is not a Grok level. */
const keyFor = (projectId: string, provider?: string): string => (provider === 'grok' ? `${projectId}#grok` : projectId);

export const chatOptionsForProject = (projectId: string | null, provider?: string): ChatOptions | undefined => {
  if (provider === 'grok') {
    // The project's pin, else its last pick, else the Settings default.
    const prefs = usePrefs.getState();
    const effort = (projectId ? prefs.grokStartByProject[projectId]?.effort : undefined) ?? (projectId ? read()[keyFor(projectId, provider)]?.effort : undefined) ?? prefs.grokStart.effort ?? undefined;
    return { ...(effort === undefined ? {} : { effort }), contextWindow: grokContextWindow(prefs.grokContextWindow) };
  }
  if (!projectId) return undefined;
  const o = read()[projectId];
  return o && Object.keys(o).length > 0 ? o : undefined;
};

/** Remembers the project's choice (an empty set forgets it). */
export function rememberChatOptions(projectId: string | null, options: ChatOptions, provider?: string): void {
  if (!projectId) return;
  try {
    const all = read();
    const key = keyFor(projectId, provider);
    const kept: ChatOptions = provider === 'grok' ? (options.effort === undefined ? {} : { effort: options.effort }) : options;
    if (Object.keys(kept).length === 0) delete all[key]; else all[key] = kept;
    localStorage.setItem(CHAT_OPTIONS.prefsStorageKey, JSON.stringify(all));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
}
