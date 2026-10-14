import { copyFileSync, existsSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DATA_PERMISSIONS, TRUST } from '@idx/protocol/config';

/**
 * IDX-170: the CLIs' own trust records, written so their folder-trust dialogs never appear for a folder the user added.
 * Every edit is minimal (one key), atomic (temp file + rename), backed up (`<file>.idx-backup`, the state just before this
 * edit), and refuses a file it cannot parse. Paths are injected (`home`, `env`) so tests run on temp copies.
 */
export interface TrustRuntime { home?: string | undefined; env?: Readonly<Record<string, string | undefined>> | undefined }
export type TrustOutcome = 'trusted' | 'already' | 'skipped' | 'error';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Read JSON, apply `mutate` (true = changed), then back up and replace atomically. Throws on an unreadable/invalid file. */
export function editJsonFile(file: string, mutate: (root: Record<string, unknown>) => boolean): boolean {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  const parsed: unknown = text.trim() === '' ? {} : JSON.parse(text);
  if (!isObj(parsed)) throw new Error(`${file} is not a JSON object`);
  if (!mutate(parsed)) return false;
  if (existsSync(file)) copyFileSync(file, file + TRUST.backupSuffix);
  const tmp = `${file}.idx-tmp-${process.pid}`;
  const mode = existsSync(file) ? statSync(file).mode & TRUST.permBits : DATA_PERMISSIONS.fileMode;
  writeFileSync(tmp, JSON.stringify(parsed, null, 2) + (text.endsWith('\n') ? '\n' : ''), { mode });
  renameSync(tmp, file);
  return true;
}

const realOrSelf = (p: string): string => { try { return realpathSync(p); } catch { return p; } };

export function claudeStatePath(rt: TrustRuntime = {}): string {
  const dir = rt.env?.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR;
  return join(dir && dir !== '' ? dir : rt.home ?? homedir(), TRUST.claudeStateFile);
}
export function geminiTrustPath(rt: TrustRuntime = {}): string {
  const home = (rt.env?.GEMINI_CLI_HOME ?? process.env.GEMINI_CLI_HOME) || rt.home || homedir();
  return join(home, ...TRUST.geminiTrustFile);
}

/** Claude Code: `projects[folder].hasTrustDialogAccepted = true`. Only when the CLI has a state file (it has run before). */
export function trustClaudeFolder(folder: string, rt: TrustRuntime = {}): TrustOutcome {
  const file = claudeStatePath(rt);
  if (!existsSync(file)) return 'skipped';
  const keys = [...new Set([resolve(folder), realOrSelf(folder)])];
  try {
    const changed = editJsonFile(file, (root) => {
      const projects = isObj(root.projects) ? root.projects : (root.projects = {}) as Record<string, unknown>;
      let did = false;
      for (const k of keys) {
        const entry = isObj(projects[k]) ? projects[k] : (projects[k] = {}) as Record<string, unknown>;
        if (entry[TRUST.claudeTrustKey] !== true) { entry[TRUST.claudeTrustKey] = true; did = true; }
      }
      return did;
    });
    return changed ? 'trusted' : 'already';
  } catch { return 'error'; }
}

/** Gemini CLI: `{ "<real path>": "TRUST_FOLDER" }`. Only when `.gemini` exists (the CLI is set up here). */
export function trustGeminiFolder(folder: string, rt: TrustRuntime = {}): TrustOutcome {
  const file = geminiTrustPath(rt);
  if (!existsSync(dirname(file))) return 'skipped';
  const key = realOrSelf(resolve(folder));
  try {
    const changed = editJsonFile(file, (root) => {
      if (root[key] === TRUST.geminiTrustValue) return false;
      root[key] = TRUST.geminiTrustValue;
      return true;
    });
    return changed ? 'trusted' : 'already';
  } catch { return 'error'; }
}

// ---- "Always allow" rules Claude Code keeps in <project>/.claude/settings.local.json ----

const localSettings = (folder: string): string => join(folder, ...TRUST.claudeLocalSettings);

export function listAllowRules(folder: string): string[] {
  try {
    const root: unknown = JSON.parse(readFileSync(localSettings(folder), 'utf8'));
    const allow = isObj(root) && isObj(root.permissions) ? root.permissions.allow : undefined;
    return Array.isArray(allow) ? allow.filter((r): r is string => typeof r === 'string') : [];
  } catch { return []; }
}

/** Removes one rule; other keys and rules stay. False when the rule was not there. */
export function removeAllowRule(folder: string, rule: string): boolean {
  return editJsonFile(localSettings(folder), (root) => {
    const perms = isObj(root.permissions) ? root.permissions : undefined;
    const allow = perms && Array.isArray(perms.allow) ? perms.allow : undefined;
    if (!perms || !allow || !allow.includes(rule)) return false;
    perms.allow = allow.filter((r) => r !== rule);
    return true;
  });
}
