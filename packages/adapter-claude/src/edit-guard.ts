import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { FILE_TOOLS } from './files-changed.js';
import { isObj } from './mapper.js';

/**
 * Ask-mode guard (switch test, H): in "Ask first" (CLI `default`) a file edit must reach IDX's permission card.
 *
 * Root cause: a PreToolUse hook that answers `permissionDecision: "allow"` skips the CLI's permission check, so
 * `canUseTool` never runs. Rahul's enabled ui-tokenize plugin does exactly that for every clean Write/Edit/MultiEdit
 * (its `passthrough()`), so edits ran unasked while IDX showed "Ask first". Measured with SDK 0.3.296 + CLI 2.1.295:
 * plain → Write ran, 0 canUseTool calls; with this hook answering `ask` → canUseTool("Write") ran, file not written.
 * `ask` from any hook wins over another hook's `allow`.
 *
 * The guard reads the mode the CLI really runs in (`permission_mode` on the hook input), so a plan approval or
 * "allow all edits this chat" (setMode acceptEdits) switches it off without IDX tracking anything. It stays out of the
 * way of the user's own Edit/Write allow rules (user, project and local settings, re-read each call so an "Always
 * allow" written to settings.local.json applies at once): those tools are left to the CLI, as in the terminal.
 */
export const ASK_MODE_CLI = 'default';
const RULE = /^(Edit|Write|MultiEdit|NotebookEdit)(?:\((.*)\))?$/;

export type ReadSettings = (path: string) => unknown;
const readJson: ReadSettings = (path) => {
  try { return JSON.parse(readFileSync(path, 'utf8')) as unknown; } catch { return undefined; }
};

export function settingsPaths(cwd: string, home: string = homedir()): string[] {
  return [
    join(home, '.claude', 'settings.json'),
    join(cwd, '.claude', 'settings.json'),
    join(cwd, '.claude', 'settings.local.json'),
  ];
}

/** Edit-family tools the user's settings already allow (any rule naming the tool; Edit rules cover every edit tool). */
export function allowedEditTools(paths: readonly string[], read: ReadSettings = readJson): Set<string> {
  const out = new Set<string>();
  for (const p of paths) {
    const s = read(p);
    const allow = isObj(s) && isObj(s.permissions) && Array.isArray(s.permissions.allow) ? s.permissions.allow : [];
    for (const rule of allow) {
      const m = typeof rule === 'string' ? RULE.exec(rule.trim()) : null;
      if (!m) continue;
      if (m[1] === 'Edit') for (const t of FILE_TOOLS) out.add(t);
      else out.add(m[1]!);
    }
  }
  return out;
}

export function askModeGuardHook(cwd: string, read: ReadSettings = readJson, home?: string): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true };
    if (input.permission_mode !== ASK_MODE_CLI || !FILE_TOOLS.has(input.tool_name)) return { continue: true };
    if (allowedEditTools(settingsPaths(input.cwd || cwd, home), read).has(input.tool_name)) return { continue: true };
    return {
      continue: true,
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: 'Ask first: IDX asks before every edit',
      },
    };
  };
}
