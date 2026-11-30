import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_PARITY, type PermissionModeId } from '@idx/protocol/config';
import type { ClaudeDefaults } from '@idx/protocol/schemas';

/** Claude Code `permissions.defaultMode` (settings schema) → IDX mode. Unknown values are ignored. */
const FROM_CLAUDE_MODE: Readonly<Record<string, PermissionModeId>> = {
  default: 'ask', acceptEdits: 'accept-edits', plan: 'plan', auto: 'auto', dontAsk: 'dont-ask', bypassPermissions: 'bypass',
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * IDX-63: what a terminal `claude` would start with, from the user's settings file. Read at every chat start (cheap,
 * and a change in the terminal applies to the next chat). Never throws: a missing or broken file gives the defaults.
 * Only these keys are read (and only the number of allow rules, never the rules); nothing else in the file (which may hold env values) leaves this function.
 */
export function readClaudeDefaults(
  opts: { home?: string | undefined; read?: ((path: string) => string) | undefined } = {},
): ClaudeDefaults {
  const path = join(opts.home ?? homedir(), CLAUDE_PARITY.userSettingsHomeRelative);
  let raw: unknown;
  try {
    raw = JSON.parse((opts.read ?? ((p: string) => readFileSync(p, 'utf8')))(path)) as unknown;
  } catch {
    raw = {};
  }
  const s = isObj(raw) ? raw : {};
  const perms = isObj(s.permissions) ? s.permissions : {};
  const mode = typeof perms.defaultMode === 'string' ? FROM_CLAUDE_MODE[perms.defaultMode] : undefined;
  return {
    permissionMode: mode ?? null,
    remoteControlAtStartup: s.remoteControlAtStartup === true,
    showThinkingSummaries: s.showThinkingSummaries !== false,
    allowRuleCount: Array.isArray(perms.allow) ? perms.allow.filter((r) => typeof r === 'string').length : 0,
  };
}
