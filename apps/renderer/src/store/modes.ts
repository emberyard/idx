import { type TrustLevelId, permissionModeInfo, trustLevelMode, trustLevelOfMode } from '#config';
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
  if (level === null) delete trustByProject[projectId]; else { trustByProject[projectId] = level; delete modeByProject[projectId]; delete modeByProject[modeKey(projectId, 'gemini')]; delete modeByProject[modeKey(projectId, 'grok')]; delete modeByProject[modeKey(projectId, 'cursor')]; }
  prefs.update({ trustByProject, modeByProject, ...(level === 'full' ? { bypassConfirmed: { ...prefs.bypassConfirmed, [projectId]: true as const } } : {}) });
}

/** ticket 330 / ticket 471: a mode is remembered per CLI: each has its own list of modes, so one never overwrites another's. */
export type ModeAgent = 'claude' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'acp';
/**
 * ticket 471: Cursor has its own bucket (it used to share Gemini's, so a Cursor pick became the next Gemini chat's mode). Nothing is copied
 * across: Gemini keeps what it had, Cursor starts from the Settings default until a mode is picked there.
 */
export const agentOf = (provider: string | null | undefined): ModeAgent => (provider === 'gemini' ? 'gemini' : provider === 'grok' ? 'grok' : provider === 'cursor' ? 'cursor' : provider === 'kimi' ? 'kimi' : provider === 'opencode' ? 'opencode' : provider === 'dsh' ? 'dsh' : provider === 'acp' ? 'acp' : 'claude');
/** The `modeByProject` key: the project id for Claude, `<id>#<cli>` for the others (same scheme as the per-project model). */
export const modeKey = (projectId: string, agent: ModeAgent): string => (agent === 'claude' ? projectId : `${projectId}#${agent}`);
/** The prefs field holding the mode last used by a CLI in any project. */
const LAST_MODE_KEY = { claude: 'lastMode', gemini: 'lastGeminiMode', grok: 'lastGrokMode', cursor: 'lastCursorMode', kimi: 'lastKimiMode', opencode: 'lastOpenCodeMode', dsh: 'lastDshMode', acp: 'lastAcpMode' } as const;

/** ticket 330: where a new chat's mode came from (the composer says so, so an inherited Bypass is never a surprise). */
export type ModeSource = 'trust' | 'always-bypass' | 'project' | 'claude-settings' | 'last' | 'default';
export interface ResolvedMode { mode: PermissionMode; source: ModeSource; }

/**
 * Permission mode for a new session in a project. A project's own Trust level comes first (ticket 169). With Always use Bypass on: Bypass, whatever was used before.
 * ticket 330: then what the person last chose for that agent in that project, then (Claude only) the mode Claude Code's own
 * settings start new chats in (`permissions.defaultMode`, ticket 63), then the mode last used in any project, then the Settings default.
 * A Bypass last used elsewhere is not carried into a project that never confirmed it. "Start new chats in the mode I used last"
 * off (rememberModeChoice): no memory is read at all, only Claude Code's setting and the Settings default.
 */
export function resolveMode(projectId: string | null, agent: ModeAgent = 'claude'): ResolvedMode {
  const prefs = usePrefs.getState();
  const own = projectId ? prefs.trustByProject[projectId] : undefined;
  if (own) return { mode: trustLevelMode(own), source: 'trust' };
  if (prefs.alwaysBypass) return { mode: 'bypass', source: 'always-bypass' };
  const fromClaude = agent === 'claude' ? claudeDefaultMode() : null;
  if (prefs.rememberModeChoice) {
    // ticket 1720: the mode last used with this CLI on ANY chat comes first, then the project's own memory. A dangerous mode (Bypass) only
    // travels into a project that already confirmed it (the existing one-time confirm); otherwise the next candidate applies, as before.
    const allowed = (m: PermissionMode | null | undefined): m is PermissionMode => !!m && !(permissionModeInfo(m).dangerous && !bypassConfirmed(projectId));
    const last = prefs[LAST_MODE_KEY[agent]];
    if (allowed(last)) return { mode: last, source: 'last' };
    const mine = projectId ? prefs.modeByProject[modeKey(projectId, agent)] : undefined;
    if (allowed(mine)) return { mode: mine, source: 'project' };
    if (fromClaude) return { mode: fromClaude, source: 'claude-settings' };
    return { mode: prefs.defaultMode, source: 'default' };
  }
  return fromClaude ? { mode: fromClaude, source: 'claude-settings' } : { mode: prefs.defaultMode, source: 'default' };
}

export const modeForProject = (projectId: string | null, agent: ModeAgent = 'claude'): PermissionMode => resolveMode(projectId, agent).mode;

/** ticket 63: the new-chat mode came from Claude Code's settings (the picker says so). */
export function modeFromClaudeSettings(): PermissionMode | null {
  return usePrefs.getState().alwaysBypass ? null : claudeDefaultMode();
}

/** Ticket 1126: forget the mode last used with this CLI, in this project and anywhere. Trust levels stay. */
export function forgetMode(agent: ModeAgent): void {
  const prefs = usePrefs.getState();
  const modeByProject = Object.fromEntries(Object.entries(prefs.modeByProject).filter(([k]) => (agent === 'claude' ? k.includes('#') : !k.endsWith(`#${agent}`))));
  prefs.update({ modeByProject, [LAST_MODE_KEY[agent]]: null });
}

/** No-op while Always use Bypass is on: switching it off later returns to the memory from before. */
export function rememberMode(projectId: string | null, mode: PermissionMode, agent: ModeAgent = 'claude'): void {
  const prefs = usePrefs.getState();
  if (prefs.alwaysBypass) return;
  if (!prefs.rememberModeChoice) return; // ticket 169: "Remember for this project" is off
  const lastKey = LAST_MODE_KEY[agent];
  if ((!projectId || prefs.modeByProject[modeKey(projectId, agent)] === mode) && prefs[lastKey] === mode) return;
  prefs.update({ ...(projectId ? { modeByProject: { ...prefs.modeByProject, [modeKey(projectId, agent)]: mode } } : {}), [lastKey]: mode });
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
export function pickMode(projectId: string | null, mode: PermissionMode, agent: ModeAgent = 'claude'): void {
  const prefs = usePrefs.getState();
  if (projectId && prefs.rememberModeChoice && !prefs.alwaysBypass && prefs.trustByProject[projectId] && trustLevelMode(prefs.trustByProject[projectId]!) !== mode) {
    const trustByProject = { ...prefs.trustByProject };
    delete trustByProject[projectId];
    prefs.update({ trustByProject });
  }
  rememberMode(projectId, mode, agent);
}
