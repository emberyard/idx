import type { PermissionMode } from '../host/rpc';
import { usePrefs } from '../theme/prefs';

/**
 * Permission mode for a new session in a project. With Always use Bypass on: Bypass, whatever was used before.
 * Otherwise the last one chosen there, else the last one used anywhere, else the Settings default.
 */
export function modeForProject(projectId: string | null): PermissionMode {
  const prefs = usePrefs.getState();
  if (prefs.alwaysBypass) return 'bypass';
  return (projectId ? prefs.modeByProject[projectId] : undefined) ?? prefs.lastMode ?? prefs.defaultMode;
}

/** No-op while Always use Bypass is on: switching it off later returns to the memory from before. */
export function rememberMode(projectId: string | null, mode: PermissionMode): void {
  const prefs = usePrefs.getState();
  if (prefs.alwaysBypass) return;
  if ((!projectId || prefs.modeByProject[projectId] === mode) && prefs.lastMode === mode) return;
  prefs.update({ ...(projectId ? { modeByProject: { ...prefs.modeByProject, [projectId]: mode } } : {}), lastMode: mode });
}

/** Bypass asks once per project (never while Always use Bypass is on); after that the picker switches straight away. */
export function bypassConfirmed(projectId: string | null): boolean {
  if (usePrefs.getState().alwaysBypass) return true;
  return projectId !== null && usePrefs.getState().bypassConfirmed[projectId] === true;
}

export function confirmBypass(projectId: string): void {
  const prefs = usePrefs.getState();
  if (prefs.bypassConfirmed[projectId]) return;
  prefs.update({ bypassConfirmed: { ...prefs.bypassConfirmed, [projectId]: true } });
}
