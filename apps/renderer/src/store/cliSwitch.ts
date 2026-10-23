import { AGENT_CHOICE_LABEL, CLI_SWITCH, permissionModeInfo, type AgentChoice, type PermissionModeId } from '#config';
import type { PermissionMode } from '../host/rpc';

/** The model lists are per provider: Antigravity is the Gemini provider's CLI. */
const providerOf = (agent: AgentChoice): string => (agent === 'antigravity' ? 'gemini' : agent);

/** The mode a CLI that lacks `mode` uses instead: the supported one nearest at or below it on the safety scale, else the safest it has. */
export function nearestSaferMode(mode: PermissionModeId, to: AgentChoice): PermissionModeId {
  const offered = CLI_SWITCH.modes[to];
  if (offered.includes(mode)) return mode;
  const rank = (m: PermissionModeId) => CLI_SWITCH.modeSafety.indexOf(m);
  const byRank = [...offered].sort((a, b) => rank(a) - rank(b));
  return [...byRank].reverse().find((m) => rank(m) <= rank(mode)) ?? byRank[0] ?? mode;
}

export interface SwitchInput {
  /** The CLI the draft's model and mode belong to, and the one picked now. */
  from: AgentChoice; to: AgentChoice;
  mode: PermissionMode; model: string | null;
  /** What the new CLI would preselect on its own (its remembered pick for this project), or null. */
  targetModel: string | null;
}
export interface SwitchResult { mode: PermissionMode; model: string | null; note: string | null }

/**
 * ticket 471 (audit D3): what a chat that has not started carries to another CLI. The mode stays when the CLI has it; else it steps to the nearest
 * safer one. A model id belongs to one CLI, so it never crosses: the new CLI uses its own remembered pick (else its default). Either change is
 * said in one line. Same CLI (another account) changes nothing. Antigravity (a terminal) is a pass-through: nothing is changed, so the way back
 * finds the draft as it was.
 */
export function carryOnSwitch(i: SwitchInput): SwitchResult {
  if (i.to === 'antigravity' || i.from === i.to) return { mode: i.mode, model: i.model, note: null };
  const cli = AGENT_CHOICE_LABEL[i.to];
  const notes: string[] = [];
  const mode = nearestSaferMode(i.mode, i.to);
  if (mode !== i.mode) notes.push(CLI_SWITCH.note.mode(permissionModeInfo(i.mode).label, cli, permissionModeInfo(mode).label));
  let model = i.model;
  if (providerOf(i.from) !== providerOf(i.to)) {
    model = i.targetModel;
    if (i.model !== null && i.model !== model) notes.push(CLI_SWITCH.note.model(i.model, cli, model ?? CLI_SWITCH.note.defaultModel));
  }
  return { mode, model, note: notes.length > 0 ? notes.join(' ') : null };
}
