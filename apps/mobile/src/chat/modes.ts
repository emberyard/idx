import {
  BYPASS_HELD, PERMISSION_MODES, PHONE_REMOTE, codexPermissionModes, cursorPermissionModes, geminiPermissionModes, grokPermissionModes, kimiPermissionModes,
  opencodePermissionModes, permissionModeDescription, permissionModeInfo, unavailableModes, DSH_CLI, type ModeAgent, type PermissionModeId, type SettableHeld,
} from '@idx/protocol/config';

/**
 * IDX-1113: the modes the phone lists, for one agent, in the desktop's order and words (PERMISSION_MODES labels, `permissionModeDescription`
 * per agent). A mode the agent cannot do, or the Mac refuses from a phone, stays in the list DIMMED with its reason (the desktop's rule: a missing
 * mode is dimmed, never hidden), so the person sees "Run without asking" and why it is not tappable instead of a list with a hole in it.
 */
export interface ModeChoice {
  id: PermissionModeId;
  label: string;
  description: string;
  /** Tappable. False = dimmed and `reason` is shown in place of the description. */
  available: boolean;
  reason?: string | undefined;
  dangerous: boolean;
}

const PHONE_MODES = PHONE_REMOTE.modes as readonly PermissionModeId[];

/** The modes an agent really has (the desktop's `useAllowedModes`, without the CLI-reported refinements a phone is not told). */
export function offeredModes(agent: string | null | undefined): readonly PermissionModeId[] {
  switch (agent) {
    case 'dsh': return DSH_CLI.modes as readonly PermissionModeId[];
    case 'codex': return codexPermissionModes();
    case 'grok': return grokPermissionModes();
    case 'kimi': return kimiPermissionModes();
    case 'opencode': return opencodePermissionModes();
    case 'cursor': return cursorPermissionModes(undefined);
    case 'gemini': return geminiPermissionModes(undefined);
    default: return PERMISSION_MODES.map((m) => m.id);
  }
}

const MODE_AGENTS: readonly string[] = ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'antigravity'];
const asModeAgent = (agent: string | null | undefined): ModeAgent => (agent && MODE_AGENTS.includes(agent) ? (agent as ModeAgent) : 'claude');

export function modeChoices(agent: string | null | undefined, held: readonly SettableHeld[] = BYPASS_HELD.defaultHeld): ModeChoice[] {
  const who = asModeAgent(agent);
  const offered = offeredModes(agent);
  const missing = new Map(unavailableModes(who, offered).map((u) => [u.id, u.reason] as const));
  return PHONE_MODES.map((id) => {
    const info = permissionModeInfo(id);
    const description = permissionModeDescription(id, who, held);
    const agentReason = offered.includes(id) ? undefined : missing.get(id) ?? `This agent has no ${info.label} mode.`;
    // IDX-1185: the Mac refuses moving a chat into Run without asking from a phone until the Face ID lane exists; say so up front.
    const macReason = id === 'bypass' && PHONE_REMOTE.bypassFromPhone === 'mac-only' ? PHONE_REMOTE.copy.bypassOnMac : undefined;
    const reason = agentReason ?? macReason;
    return { id, label: info.label, description, available: reason === undefined, reason, dangerous: info.dangerous };
  });
}
