import { CHAT_OPTIONS } from '#config';
import type { ChatOptions } from '../host/rpc';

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

export const chatOptionsForProject = (projectId: string | null): ChatOptions | undefined => {
  if (!projectId) return undefined;
  const o = read()[projectId];
  return o && Object.keys(o).length > 0 ? o : undefined;
};

/** Remembers the project's choice (an empty set forgets it). */
export function rememberChatOptions(projectId: string | null, options: ChatOptions): void {
  if (!projectId) return;
  try {
    const all = read();
    if (Object.keys(options).length === 0) delete all[projectId]; else all[projectId] = options;
    localStorage.setItem(CHAT_OPTIONS.prefsStorageKey, JSON.stringify(all));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
}
