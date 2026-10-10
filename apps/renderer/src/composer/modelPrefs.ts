import { MODELS } from '#config';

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

export function rememberModel(projectId: string, model: string): void {
  try {
    localStorage.setItem(MODELS.prefsStorageKey, JSON.stringify({ ...read(), [projectId]: model }));
  } catch {
    // storage unavailable: the choice still applies to this window's draft
  }
}
