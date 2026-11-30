import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { CLAUDE_PROTECTED_PATHS } from '@idx/protocol/config';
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

type Rule = { tool: string; spec: string | null; source: 'user' | 'project' };

/**
 * Edit-family allow rules from the settings files (`Tool` or `Tool(specifier)`). `paths` is the `settingsPaths` order:
 * the first is the user's file, the rest are the project's (a `/path` rule is anchored differently for each).
 */
function editRules(paths: readonly string[], read: ReadSettings): Rule[] {
  const out: Rule[] = [];
  paths.forEach((p, i) => {
    const s = read(p);
    const allow = isObj(s) && isObj(s.permissions) && Array.isArray(s.permissions.allow) ? s.permissions.allow : [];
    for (const rule of allow) {
      const m = typeof rule === 'string' ? RULE.exec(rule.trim()) : null;
      if (!m) continue;
      const spec = m[2]?.trim();
      out.push({ tool: m[1]!, spec: spec ? spec : null, source: i === 0 ? 'user' : 'project' });
    }
  });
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

/** The path with its deepest existing parent resolved (symlinks), so a link out of the folder is seen. */
function realOf(p: string): string {
  let cur = p;
  const rest: string[] = [];
  for (;;) {
    try { return join(realpathSync(cur), ...rest.reverse()); } catch {
      const up = dirname(cur);
      if (up === cur) return p;
      rest.push(basename(cur));
      cur = up;
    }
  }
}

/** A path Claude Code itself never auto-approves (`CLAUDE_PROTECTED_PATHS`), compared lower-case: `.claude`, `.git`, shell rc files, ... */
function isProtectedPath(p: string): boolean {
  const norm = p.toLowerCase().split(/[\\/]+/).join('/');
  const segs = norm.split('/');
  if (CLAUDE_PROTECTED_PATHS.files.includes(segs[segs.length - 1] as never)) return true;
  return CLAUDE_PROTECTED_PATHS.dirs.some((d) => `/${norm}/`.includes(`/${d}/`));
}

/**
 * Does one path rule cover this file, never looser than the CLI? `//abs` = absolute, `~/x` = home, `/x` = the project root
 * (from the user's settings: ~/.claude), `x` / `./x` = relative to the working folder. `*` and `**` mean everything under the
 * working folder. A `..` segment never matches. The written path and its symlink-resolved path must both match.
 */
export function ruleCoversPath(spec: string, file: unknown, cwd: string, home: string = homedir(), source: 'user' | 'project' = 'project'): boolean {
  if (typeof file !== 'string' || file === '') return false;
  if (file.split(/[\\/]+/).includes('..')) return false;
  const abs = isAbsolute(file) ? normalize(file) : resolve(cwd, file);
  const one = (target: string, real: boolean): boolean => {
    const rb = (b: string): string => (real ? realOf(b) : b);
    let base: string; let g = spec;
    if (g === '*') g = '**';
    if (g.startsWith('//')) { const ga = g.slice(1); return globToRegExp(real && !/[*?]/.test(ga) ? realOf(ga) : ga).test(target); }
    if (g.startsWith('~/')) { base = rb(home); g = g.slice(2); }
    else if (g.startsWith('/')) { base = rb(source === 'user' ? join(home, '.claude') : cwd); g = g.slice(1); }
    else { base = rb(cwd); g = g.replace(/^\.\//, ''); }
    const rel = relative(base, target);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
    return globToRegExp(g).test(rel.split(sep).join('/'));
  };
  return one(abs, false) && one(realOf(abs), true);
}

/**
 * Does the user's own allow list already cover this edit? Only then is it left to the CLI. Never looser than Claude Code:
 * only `Edit(path)` takes a path (a Write/MultiEdit/NotebookEdit rule counts only with no specifier), only a bare `Edit`
 * (no specifier) means everywhere, and a path the CLI itself protects (`CLAUDE_PROTECTED_PATHS`: `.claude`, `.git`, rc files, ...) is never skipped.
 */
export function editAllowed(paths: readonly string[], tool: string, file: unknown, cwd: string, read: ReadSettings = readJson, home?: string): boolean {
  if (typeof file === 'string' && (isProtectedPath(file) || isProtectedPath(realOf(isAbsolute(file) ? file : resolve(cwd, file))))) return false;
  return editRules(paths, read).some((r) => {
    if (r.tool !== tool && r.tool !== 'Edit') return false;
    if (r.spec === null) return true;
    if (r.tool !== 'Edit') return false;
    return ruleCoversPath(r.spec, file, cwd, home, r.source);
  });
}

export function askModeGuardHook(cwd: string, read: ReadSettings = readJson, home?: string): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return { continue: true };
    if (input.permission_mode !== ASK_MODE_CLI || !FILE_TOOLS.has(input.tool_name)) return { continue: true };
    const file = isObj(input.tool_input) ? (input.tool_input.file_path ?? input.tool_input.notebook_path) : undefined;
    if (editAllowed(settingsPaths(cwd, home), input.tool_name, file, cwd, read, home)) return { continue: true };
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
