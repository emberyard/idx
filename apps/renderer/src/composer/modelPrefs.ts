import { MODELS } from '#config';
import { useSyncExternalStore } from 'react';
import { usePrefs } from '../theme/prefs';

/** Model last picked per project (localStorage; a per-viewer convenience, so failures are ignored). */
function read(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(MODELS.prefsStorageKey) ?? '{}');
    if (typeof raw !== 'object' || raw === null) return {};
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

export function modelForProject(projectId: string | null): string | null {
  return projectId ? read()[projectId] ?? null : null;
}

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === MODELS.prefsStorageKey) cb(); };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(cb); window.removeEventListener('storage', onStorage); };
};

/**
 * Model preselected for a new session: the project's last pick, else the model last used anywhere,
 * else `null` (the CLI default).
 */
export function preferredModel(projectId: string | null): string | null {
  return modelForProject(projectId) ?? usePrefs.getState().lastModel;
}

/** Records a pick (or a session started with an explicit model): globally, and for the project when there is one. */
export function rememberModel(projectId: string | null, model: string): void {
  if (usePrefs.getState().lastModel !== model) usePrefs.getState().update({ lastModel: model });
  if (!projectId) { for (const cb of listeners) cb(); return; }
  try {
    localStorage.setItem(MODELS.prefsStorageKey, JSON.stringify({ ...read(), [projectId]: model }));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
  for (const cb of listeners) cb();
}

/** `preferredModel`, re-rendering when a pick is made here or in another window. */
export function usePreferredModel(projectId: string | null): string | null {
  const project = useSyncExternalStore(subscribe, () => modelForProject(projectId));
  const last = usePrefs((p) => p.lastModel);
  return project ?? last;
}
