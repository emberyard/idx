import type { PermissionMode } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

/** Permission mode for a new session in a project: the last one chosen there, else the Settings default. */
export function modeForProject(projectId: string | null): PermissionMode {
  const prefs = usePrefs.getState();
  return (projectId ? prefs.modeByProject[projectId] : undefined) ?? prefs.defaultMode;
}

export function rememberMode(projectId: string, mode: PermissionMode): void {
  const prefs = usePrefs.getState();
  if (prefs.modeByProject[projectId] === mode) return;
  prefs.update({ modeByProject: { ...prefs.modeByProject, [projectId]: mode } });
}

/** Bypass asks once per project; after that the picker switches straight away. */
export function bypassConfirmed(projectId: string | null): boolean {
  return projectId !== null && usePrefs.getState().bypassConfirmed[projectId] === true;
}

export function confirmBypass(projectId: string): void {
  const prefs = usePrefs.getState();
  if (prefs.bypassConfirmed[projectId]) return;
  prefs.update({ bypassConfirmed: { ...prefs.bypassConfirmed, [projectId]: true } });
}
