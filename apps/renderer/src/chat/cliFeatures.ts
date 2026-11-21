import { CLI_FEATURES } from '#config';
import type { MenuEntry } from '../ui';

/**
 * ticket 473 (decision D2): the one place that says what a chat's CLI can do. A control a CLI cannot offer is never removed:
 * callers keep it in its slot, dimmed, with `reason` on hover and focus and as its accessible description.
 */
export type ChatCli = (typeof CLI_FEATURES.clis)[number];
export type FeatureControl = (typeof CLI_FEATURES.controls)[number];

/** The CLI behind a chat or draft; null for something that is not a chat (a Shell session). Antigravity is a Gemini-kind chat on an Antigravity account. */
export function chatCli(kind: string | undefined, antigravity: boolean): ChatCli | null {
  if (kind === 'gemini') return antigravity ? 'antigravity' : 'gemini';
  return kind === 'claude' || kind === 'codex' || kind === 'grok' || kind === 'cursor' || kind === 'kimi' || kind === 'opencode' || kind === 'dsh' ? kind : null;
}

export type FeatureState = { supported: true } | { supported: false; reason: string };

/** The CLIs the app can set a thinking effort on (each lists its own levels). */
const EFFORT_CLIS: readonly ChatCli[] = ['claude', 'grok', 'antigravity', 'codex', 'opencode', 'dsh'];

const isClaudeOnly = (c: FeatureControl): c is (typeof CLI_FEATURES.claudeOnly)[number] => (CLI_FEATURES.claudeOnly as readonly string[]).includes(c);

/** CLI-level support (the model- and chat-level limits of a Claude chat are added by the callers). */
export function featureState(cli: ChatCli, control: FeatureControl): FeatureState {
  const name = CLI_FEATURES.names[cli];
  // ticket 499: Grok takes an effort level over ACP (session/set_config_option); the per-model levels are checked by the caller.
  // Codex reads its levels from the model list; OpenCode and DeepSeek Harness from a fixed select (CLI_FEATURES.fixedEffortLevels).
  if (control === 'effort') return EFFORT_CLIS.includes(cli) ? { supported: true } : { supported: false, reason: CLI_FEATURES.effort[cli] ?? '' };
  if (control === 'context') return (CLI_FEATURES.contextFrom as readonly string[]).includes(cli) ? { supported: true } : { supported: false, reason: CLI_FEATURES.contextNotReportedHelp(name) };
  if (cli === 'codex' && (CLI_FEATURES.codexAlso as readonly string[]).includes(control)) return { supported: true };
  if (isClaudeOnly(control) && cli !== 'claude') return { supported: false, reason: CLI_FEATURES.claudeOnlyReason[control](name) };
  return { supported: true };
}

type Item = Extract<MenuEntry, { kind: 'item' }>;

/**
 * A menu entry in its normal place: as given where the CLI supports it, otherwise the same row dimmed with the reason in its
 * description (`aria-disabled`, so it is still read out). A switch or submenu loses its state and children when dimmed.
 */
export function standardEntry(cli: ChatCli | null, control: FeatureControl, entry: Item): Item {
  if (cli === null) return { ...entry, disabled: true, description: CLI_FEATURES.unavailable, onSelect: () => undefined };
  const s = featureState(cli, control);
  if (s.supported) return entry;
  const { checked: _checked, submenu: _submenu, keepOpen: _keep, ...rest } = entry;
  return { ...rest, disabled: true, description: s.reason, onSelect: () => undefined };
}
