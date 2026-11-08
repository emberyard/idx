import { CHAT_OPTIONS, LAST_USED, grokContextWindow } from '#config';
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
    const effort = (projectId ? prefs.grokStartByProject[projectId]?.effort : undefined) ?? (projectId ? read()[keyFor(projectId, provider)]?.effort : undefined) ?? read()[keyFor(LAST_USED.anyProjectKey, provider)]?.effort ?? prefs.grokStart.effort ?? undefined;
    return { ...(effort === undefined ? {} : { effort }), contextWindow: grokContextWindow(prefs.grokContextWindow) };
  }
  const o = projectId ? read()[projectId] : undefined;
  if (o && Object.keys(o).length > 0) return o;
  // ticket 827: no choice in this project yet: the effort last chosen with Claude anywhere.
  const effort = read()[LAST_USED.anyProjectKey]?.effort;
  return effort === undefined ? undefined : { effort };
};

/** Ticket 1126: drop this CLI's remembered options (project and global). */
export function forgetChatOptions(provider?: string): void {
  try {
    const all = read();
    for (const key of Object.keys(all)) {
      if (provider === 'grok' ? key.endsWith('#grok') : !key.includes('#')) delete all[key];
    }
    localStorage.setItem(CHAT_OPTIONS.prefsStorageKey, JSON.stringify(all));
  } catch { /* storage unavailable */ }
}

/** Remembers the project's choice (an empty set forgets it). */
export function rememberChatOptions(projectId: string | null, options: ChatOptions, provider?: string): void {
  try {
    const all = read();
    const kept: ChatOptions = provider === 'grok' ? (options.effort === undefined ? {} : { effort: options.effort }) : options;
    // ticket 827: also kept for the CLI as a whole (effort only), so a new chat in any project starts on it.
    const anyKey = keyFor(LAST_USED.anyProjectKey, provider);
    if (kept.effort === undefined) delete all[anyKey]; else all[anyKey] = { effort: kept.effort };
    if (projectId) {
      const key = keyFor(projectId, provider);
      if (Object.keys(kept).length === 0) delete all[key]; else all[key] = kept;
    }
    localStorage.setItem(CHAT_OPTIONS.prefsStorageKey, JSON.stringify(all));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
}
