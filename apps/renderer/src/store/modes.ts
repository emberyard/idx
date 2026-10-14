import { type TrustLevelId, trustLevelMode, trustLevelOfMode } from '#config';
import type { PermissionMode } from '../host/rpc';
import { usePrefs } from '../theme/prefs';
import { claudeDefaultMode } from './claudeDefaults';

/** ticket 169: the Settings-wide trust level (Full access = Always use Bypass); null = a mode that is none of the three ("Custom"). */
export function globalTrust(): TrustLevelId | null {
  const p = usePrefs.getState();
  return p.alwaysBypass ? 'full' : trustLevelOfMode(p.defaultMode);
}

/** ticket 169: what a project runs at: its own Trust choice, else the Settings-wide level. */
export function projectTrust(projectId: string | null): { level: TrustLevelId | null; own: boolean } {
  const own = projectId ? usePrefs.getState().trustByProject[projectId] : undefined;
  return own ? { level: own, own: true } : { level: globalTrust(), own: false };
}

/** Settings ▸ Trust & permissions: one level for every project without its own. Full access is Always use Bypass. */
export function setGlobalTrust(level: TrustLevelId): void {
  const prefs = usePrefs.getState();
  if (level === 'full') { prefs.update({ alwaysBypass: true, alwaysBypassIntroduced: true }); return; }
  prefs.update({ alwaysBypass: false, defaultMode: trustLevelMode(level) });
}

/** Project menu ▸ Trust: null = follow Settings again. A deliberate pick replaces the remembered mode for the project. */
export function setProjectTrust(projectId: string, level: TrustLevelId | null): void {
  const prefs = usePrefs.getState();
  const trustByProject = { ...prefs.trustByProject };
  const modeByProject = { ...prefs.modeByProject };
  if (level === null) delete trustByProject[projectId]; else { trustByProject[projectId] = level; delete modeByProject[projectId]; }
  prefs.update({ trustByProject, modeByProject, ...(level === 'full' ? { bypassConfirmed: { ...prefs.bypassConfirmed, [projectId]: true as const } } : {}) });
}

/**
 * Permission mode for a new session in a project. A project's own Trust level comes first (ticket 169). With Always use Bypass on: Bypass, whatever was used before.
 * ticket 63: else the mode Claude Code's own settings start new chats in (`permissions.defaultMode`, like the terminal).
 * Otherwise the last one chosen there, else the last one used anywhere, else the Settings default.
 */
export function modeForProject(projectId: string | null): PermissionMode {
  const prefs = usePrefs.getState();
  const own = projectId ? prefs.trustByProject[projectId] : undefined;
  if (own) return trustLevelMode(own);
  if (prefs.alwaysBypass) return 'bypass';
  return claudeDefaultMode() ?? (projectId ? prefs.modeByProject[projectId] : undefined) ?? prefs.lastMode ?? prefs.defaultMode;
}

/** ticket 63: the new-chat mode came from Claude Code's settings (the picker says so). */
export function modeFromClaudeSettings(): PermissionMode | null {
  return usePrefs.getState().alwaysBypass ? null : claudeDefaultMode();
}

/** No-op while Always use Bypass is on: switching it off later returns to the memory from before. */
export function rememberMode(projectId: string | null, mode: PermissionMode): void {
  const prefs = usePrefs.getState();
  if (prefs.alwaysBypass) return;
  if (!prefs.rememberModeChoice) return; // ticket 169: "Remember for this project" is off
  if ((!projectId || prefs.modeByProject[projectId] === mode) && prefs.lastMode === mode) return;
  prefs.update({ ...(projectId ? { modeByProject: { ...prefs.modeByProject, [projectId]: mode } } : {}), lastMode: mode });
}

/** Bypass asks once per project (never while Always use Bypass is on); after that the picker switches straight away. */
export function bypassConfirmed(projectId: string | null): boolean {
  if (usePrefs.getState().alwaysBypass) return true;
  if (projectId !== null && usePrefs.getState().trustByProject[projectId] === 'full') return true;
  return projectId !== null && usePrefs.getState().bypassConfirmed[projectId] === true;
}

export function confirmBypass(projectId: string): void {
  const prefs = usePrefs.getState();
  if (prefs.bypassConfirmed[projectId]) return;
  prefs.update({ bypassConfirmed: { ...prefs.bypassConfirmed, [projectId]: true } });
}

/**
 * ticket 169: the user picked a mode in the composer. With "Remember for this project" on it becomes the project's default,
 * so a Trust level set earlier for the project (which would outrank it) is dropped. Off: this chat only.
 */
export function pickMode(projectId: string | null, mode: PermissionMode): void {
  const prefs = usePrefs.getState();
  if (projectId && prefs.rememberModeChoice && !prefs.alwaysBypass && prefs.trustByProject[projectId] && trustLevelMode(prefs.trustByProject[projectId]!) !== mode) {
    const trustByProject = { ...prefs.trustByProject };
    delete trustByProject[projectId];
    prefs.update({ trustByProject });
  }
  rememberMode(projectId, mode);
}
