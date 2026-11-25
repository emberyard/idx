import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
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
 * way of the user's own Edit/Write allow rules (only for the paths a rule's scope covers: IDX-1411) (user, project and local settings, re-read each call so an "Always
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

type Rule = { tool: string; spec: string | null };

/** Edit-family allow rules from the settings files (`Tool` or `Tool(specifier)`). */
function editRules(paths: readonly string[], read: ReadSettings): Rule[] {
  const out: Rule[] = [];
  for (const p of paths) {
    const s = read(p);
    const allow = isObj(s) && isObj(s.permissions) && Array.isArray(s.permissions.allow) ? s.permissions.allow : [];
    for (const rule of allow) {
      const m = typeof rule === 'string' ? RULE.exec(rule.trim()) : null;
      if (!m) continue;
      const spec = m[2]?.trim();
      out.push({ tool: m[1]!, spec: spec ? spec : null });
    }
  }
  return out;
}

/** Edit-family tools the user's settings name in any allow rule (scope ignored; see `editAllowed` for the real decision). */
export function allowedEditTools(paths: readonly string[], read: ReadSettings = readJson): Set<string> {
  const out = new Set<string>();
  for (const r of editRules(paths, read)) {
    if (r.tool === 'Edit') for (const t of FILE_TOOLS) out.add(t);
    else out.add(r.tool);
  }
  return out;
}

function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[\\^$.|+(){}\[\]]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/**
 * Does one allow rule cover this file? Claude's path rules: `//abs` = absolute, `~/x` = home, `/x` = project root,
 * `x` or `./x` = relative to the working folder. A file outside the folder only matches an absolute or `~` rule, and a
 * `..` segment never matches (the CLI resolves it; we stay careful and ask).
 */
export function ruleCoversPath(spec: string | null, file: unknown, cwd: string, home: string = homedir()): boolean {
  if (spec === null || spec === '*' || spec === '**') return true;
  if (typeof file !== 'string' || file === '') return false;
  const segs = file.split(/[\\/]+/);
  if (segs.includes('..')) return false;
  const abs = isAbsolute(file) ? normalize(file) : resolve(cwd, file);
  let target: string; // the path the glob is matched against
  let base: string;
  if (spec.startsWith('//')) { target = abs; base = ''; spec = spec.slice(1); }
  else if (spec.startsWith('~/')) { base = home; spec = spec.slice(2); target = abs; }
  else if (spec.startsWith('/')) { base = cwd; spec = spec.slice(1); target = abs; }
  else { base = cwd; spec = spec.replace(/^\.\//, ''); target = abs; }
  if (base === '') return globToRegExp(spec).test(target);
  const rel = relative(base, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  return globToRegExp(spec).test(rel.split(sep).join('/'));
}

/** Does the user's own allow list already cover this edit? Only then is it left to the CLI. */
export function editAllowed(paths: readonly string[], tool: string, file: unknown, cwd: string, read: ReadSettings = readJson, home?: string): boolean {
  return editRules(paths, read).some((r) => (r.tool === tool || r.tool === 'Edit') && ruleCoversPath(r.spec, file, cwd, home));
}

export function askModeGuardHook(cwd: string, read: ReadSettings = readJson, home?: string): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true };
    if (input.permission_mode !== ASK_MODE_CLI || !FILE_TOOLS.has(input.tool_name)) return { continue: true };
    const dir = input.cwd || cwd;
    const file = isObj(input.tool_input) ? (input.tool_input.file_path ?? input.tool_input.notebook_path) : undefined;
    if (editAllowed(settingsPaths(dir, home), input.tool_name, file, dir, read, home)) return { continue: true };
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
