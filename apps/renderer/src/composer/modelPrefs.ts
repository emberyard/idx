import { MODELS } from '#config';
import { useSyncExternalStore } from 'react';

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

export function rememberModel(projectId: string, model: string): void {
  try {
    localStorage.setItem(MODELS.prefsStorageKey, JSON.stringify({ ...read(), [projectId]: model }));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
  for (const cb of listeners) cb();
}

/** The project's picked model, re-rendering when a pick is made here or in another window. */
export function useProjectModel(projectId: string | null): string | null {
  return useSyncExternalStore(subscribe, () => modelForProject(projectId));
}
