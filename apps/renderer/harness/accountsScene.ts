/**
 * ticket 1402: the capture page's `accounts` scenes (capture.html?scene=accounts | accounts-new). The owner's set of agents: three Claude
 * accounts with long names, plus Antigravity, Cursor, Grok, Gemini, Codex, Kimi, OpenCode and DeepSeek, each with its own model list and
 * a usage reading. Used only by the capture page (pictures of the composer chip and the model picker); not a product route.
 */
import type { AccountUsage, ModelInfo, Profile } from '../src/host/rpc';

const p = (id: string, label: string, provider: string, kind: string): Profile => ({ id, label, provider, kind, env: {} } as unknown as Profile);

export const SCENE_PROFILES: Profile[] = [
  p('claude-main', 'Main Claude Sub', 'claude', 'claude-default'),
  p('claude-second', 'Second Claude Sub', 'claude', 'claude-keychain'),
  p('claude-dubmate', 'Claude Dubmate', 'claude', 'claude-keychain'),
  p('agy', 'Antigravity Google', 'gemini', 'antigravity-google'),
  p('cursor', 'Cursor', 'cursor', 'cursor-default'),
  p('grok', 'Grok', 'grok', 'grok-default'),
  p('gemini', 'Gemini', 'gemini', 'gemini-default'),
  p('codex', 'Codex', 'codex', 'codex-default'),
  p('kimi', 'Kimi', 'kimi', 'kimi-default'),
  p('opencode', 'OpenCode', 'opencode', 'opencode-default'),
  p('dsh', 'DeepSeek Harness', 'dsh', 'dsh-default'),
];

const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, description: `${displayName}.`, ...extra } as ModelInfo);
const effort = { supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] } as Partial<ModelInfo>;
const CLAUDE: ModelInfo[] = [
  m('default', 'Default (recommended)', { isDefault: true, resolvedModel: 'claude-opus-5-5', ...effort } as Partial<ModelInfo>),
  m('claude-opus-5-5', 'Opus 5.5', effort), m('claude-sonnet-5-5', 'Sonnet 5.5', effort), m('claude-haiku-5-5', 'Haiku 5.5'),
  m('claude-fable-5-2', 'Fable 5.2', effort), m('claude-opus-5', 'Opus 5', effort), m('claude-sonnet-5', 'Sonnet 5', effort),
];
const LISTS: Record<string, ModelInfo[]> = {
  claude: CLAUDE,
  gemini: [m('auto', 'Auto', { isDefault: true } as Partial<ModelInfo>), m('gemini-3-pro', 'Gemini 3 Pro'), m('gemini-3-flash', 'Gemini 3 Flash')],
  cursor: [m('auto', 'Auto', { isDefault: true } as Partial<ModelInfo>), m('composer-2', 'Composer 2'), m('grok-code', 'Grok Code')],
  grok: [m('grok-build', 'Grok Build'), m('grok-4-fast', 'Grok 4 Fast')],
  codex: [m('gpt-5-codex', 'GPT-5 Codex', effort), m('gpt-5', 'GPT-5', effort)],
  kimi: [m('kimi-k3', 'Kimi K3')],
  opencode: [m('opencode/beam-free', 'OpenCode/Beam Free'), m('opencode/sonic', 'OpenCode/Sonic')],
  dsh: [m('deepseek-v4', 'DeepSeek V4')],
};
export const sceneModels = (accountId: string): ModelInfo[] => {
  const prof = SCENE_PROFILES.find((x) => x.id === accountId);
  return LISTS[prof?.provider ?? 'claude'] ?? [];
};

const week = (id: string, percent: number, now: number): AccountUsage => ({
  accountId: id, windows: [{ id: 'seven_day', percent, resetsAt: now + 3 * 86_400_000 }, { id: 'five_hour', percent: Math.min(percent, 40), resetsAt: now + 2 * 3_600_000 }], updatedAt: now,
} as AccountUsage);
export const sceneUsage = (now: number): AccountUsage[] => [
  week('claude-main', 100, now), week('claude-second', 11, now), week('claude-dubmate', 8, now),
  week('cursor', 100, now), week('grok', 100, now), week('codex', 46, now),
];
