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

/** ticket 499, ticket 1917: every CLI keeps its own memory (`<project>#<cli>`; Claude the plain key): one CLI's level is not another's. */
const keyFor = (projectId: string, provider?: string): string => (provider === undefined || provider === 'claude' ? projectId : `${projectId}#${provider}`);

export const chatOptionsForProject = (projectId: string | null, provider?: string): ChatOptions | undefined => {
  if (provider === 'grok') {
    // The project's pin, else its last pick, else the Settings default.
    const prefs = usePrefs.getState();
    const all = read();
    const anyUse = all[keyFor(LAST_USED.anyProjectKey, provider)];
    // ticket 1720: the level last used on any chat first (an entry with no level = Default was chosen), the project's own pick only when nothing was used yet.
    const effort = (projectId ? prefs.grokStartByProject[projectId]?.effort : undefined) ?? (anyUse !== undefined ? anyUse.effort : projectId ? all[keyFor(projectId, provider)]?.effort : undefined) ?? prefs.grokStart.effort ?? undefined;
    return { ...(effort === undefined ? {} : { effort }), contextWindow: grokContextWindow(prefs.grokContextWindow) };
  }
  // ticket 1720: the options (effort, fast mode, output style) last used on ANY chat; an empty record = Default was chosen last.
  const all = read();
  const anyUse = all[keyFor(LAST_USED.anyProjectKey, provider)];
  if (anyUse !== undefined) return Object.keys(anyUse).length > 0 ? anyUse : undefined;
  const o = projectId ? all[keyFor(projectId, provider)] : undefined;
  return o && Object.keys(o).length > 0 ? o : undefined;
};

/** Ticket 1126: drop this CLI's remembered options (project and global). */
export function forgetChatOptions(provider?: string): void {
  try {
    const all = read();
    const own = keyFor('', provider);
    for (const key of Object.keys(all)) {
      if (own ? key.endsWith(own) : !key.includes('#')) delete all[key];
    }
    localStorage.setItem(CHAT_OPTIONS.prefsStorageKey, JSON.stringify(all));
  } catch { /* storage unavailable */ }
}

/** Remembers the project's choice (an empty set forgets it). */
export function rememberChatOptions(projectId: string | null, options: ChatOptions, provider?: string): void {
  try {
    const all = read();
    // ticket 2009: the summarise point belongs to one chat, so a new chat never inherits it.
    const { autoCompactWindow: _own, ...shared } = options;
    const kept: ChatOptions = provider === 'grok' ? (options.effort === undefined ? {} : { effort: options.effort }) : shared;
    // ticket 827: also kept for the CLI as a whole (so a new chat in any project starts on it; ticket 1720: all options, an empty record when Default was chosen).
    const anyKey = keyFor(LAST_USED.anyProjectKey, provider);
    all[anyKey] = provider === 'grok' ? (kept.effort === undefined ? {} : { effort: kept.effort }) : { ...kept };
    if (projectId) {
      const key = keyFor(projectId, provider);
      if (Object.keys(kept).length === 0) delete all[key]; else all[key] = kept;
    }
    localStorage.setItem(CHAT_OPTIONS.prefsStorageKey, JSON.stringify(all));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
}
