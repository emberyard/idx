import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DATA_PERMISSIONS, TRUST } from '@idx/protocol/config';

/**
 * IDX-170 / IDX-623: the CLIs' own trust records. IDX never writes them on its own: quiet-files.ts asks first, then calls the
 * writers here. Every edit is minimal (one key), atomic (temp file + rename), backed up INTO IDX's OWN data folder (`backupTo`,
 * never beside the CLI's file), and refuses a file it cannot parse. Paths are injected (`home`, `env`) so tests run on temp copies.
 */
export interface TrustRuntime { home?: string | undefined; env?: Readonly<Record<string, string | undefined>> | undefined }
export type TrustOutcome = 'trusted' | 'already' | 'skipped' | 'error';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parsed JSON object of `file` ('{}' when absent or empty). Throws on an unreadable/invalid file. */
export function readJsonObject(file: string): Record<string, unknown> {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  const parsed: unknown = text.trim() === '' ? {} : JSON.parse(text);
  if (!isObj(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed;
}

/**
 * Read JSON, apply `mutate` (true = changed), then copy the old file to `backupTo` (IDX's data folder) and replace atomically.
 * Throws on an unreadable/invalid file, and when the backup cannot be made (no edit without a backup).
 */
export function editJsonFile(file: string, mutate: (root: Record<string, unknown>) => boolean, backupTo: string): boolean {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '{}';
  const parsed = readJsonObject(file);
  if (!mutate(parsed)) return false;
  if (existsSync(file)) {
    mkdirSync(dirname(backupTo), { recursive: true, mode: DATA_PERMISSIONS.dirMode });
    copyFileSync(file, backupTo);
  }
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

/** What one key held before IDX set it (`absent` = the key, or for Claude the whole project entry, was not there). */
export type PriorValue = { absent: true; entryAbsent?: boolean } | { absent: false; value: unknown };
/** What a trust edit would do (or did): the file, each key with its value before, and the lines to show the user. */
export interface TrustPlan { file: string; keys: string[]; prior: Record<string, PriorValue>; before: string[]; after: string[]; createsFile: boolean }

const claudeKeys = (folder: string): string[] => [...new Set([resolve(folder), realOrSelf(folder)])];
const geminiKey = (folder: string): string => realOrSelf(resolve(folder));
const line = (k: string, v: unknown): string => `${JSON.stringify(k)}: ${JSON.stringify(v)}`;

/** Claude Code: `projects[folder].hasTrustDialogAccepted = true`. Nothing is written. 'skipped' when the CLI has no state file. */
export function planClaudeTrust(folder: string, rt: TrustRuntime = {}): TrustPlan | 'skipped' | 'already' | 'error' {
  const file = claudeStatePath(rt);
  if (!existsSync(file)) return 'skipped';
  let root: Record<string, unknown>;
  try { root = readJsonObject(file); } catch { return 'error'; }
  const projects = isObj(root.projects) ? root.projects : {};
  const prior: Record<string, PriorValue> = {};
  const before: string[] = [];
  const after: string[] = [];
  for (const k of claudeKeys(folder)) {
    const entry = projects[k];
    if (isObj(entry) && entry[TRUST.claudeTrustKey] === true) continue;
    const has = isObj(entry) && TRUST.claudeTrustKey in entry;
    prior[k] = has ? { absent: false, value: (entry as Record<string, unknown>)[TRUST.claudeTrustKey] } : { absent: true, entryAbsent: !isObj(entry) };
    before.push(`projects › ${k} › ${has ? line(TRUST.claudeTrustKey, (entry as Record<string, unknown>)[TRUST.claudeTrustKey]) : `${TRUST.claudeTrustKey} (not set)`}`);
    after.push(`projects › ${k} › ${line(TRUST.claudeTrustKey, true)}`);
  }
  const keys = Object.keys(prior);
  return keys.length === 0 ? 'already' : { file, keys, prior, before, after, createsFile: false };
}

/** Gemini CLI: `{ "<real path>": "TRUST_FOLDER" }`. Nothing is written. 'skipped' when `.gemini` does not exist (CLI not set up). */
export function planGeminiTrust(folder: string, rt: TrustRuntime = {}): TrustPlan | 'skipped' | 'already' | 'error' {
  const file = geminiTrustPath(rt);
  if (!existsSync(dirname(file))) return 'skipped';
  let root: Record<string, unknown>;
  try { root = readJsonObject(file); } catch { return 'error'; }
  const key = geminiKey(folder);
  if (root[key] === TRUST.geminiTrustValue) return 'already';
  const has = key in root;
  return {
    file, keys: [key], prior: { [key]: has ? { absent: false, value: root[key] } : { absent: true } },
    before: [has ? line(key, root[key]) : `${JSON.stringify(key)} (not set)`], after: [line(key, TRUST.geminiTrustValue)], createsFile: !existsSync(file),
  };
}

/** Applies a Claude plan (keys only; anything changed since the plan is kept). `backupTo` is a path in IDX's data folder. */
export function applyClaudeTrust(plan: TrustPlan, backupTo: string): boolean {
  return editJsonFile(plan.file, (root) => {
    const projects = isObj(root.projects) ? root.projects : (root.projects = {}) as Record<string, unknown>;
    let did = false;
    for (const k of plan.keys) {
      const entry = isObj(projects[k]) ? projects[k] : (projects[k] = {}) as Record<string, unknown>;
      if (entry[TRUST.claudeTrustKey] !== true) { entry[TRUST.claudeTrustKey] = true; did = true; }
    }
    return did;
  }, backupTo);
}

export function applyGeminiTrust(plan: TrustPlan, backupTo: string): boolean {
  return editJsonFile(plan.file, (root) => {
    let did = false;
    for (const k of plan.keys) if (root[k] !== TRUST.geminiTrustValue) { root[k] = TRUST.geminiTrustValue; did = true; }
    return did;
  }, backupTo);
}

/**
 * Undo of a Claude trust edit: each key goes back to what it held (removed when it was not there; the project entry is removed
 * only when IDX made it and it still holds nothing else). Every other key, including ones the CLI wrote since, is kept.
 */
export function revertClaudeTrust(file: string, prior: Record<string, PriorValue>, backupTo: string): boolean {
  if (!existsSync(file)) return false;
  return editJsonFile(file, (root) => {
    const projects = isObj(root.projects) ? root.projects : undefined;
    if (!projects) return false;
    let did = false;
    for (const [k, p] of Object.entries(prior)) {
      const entry = projects[k];
      if (!isObj(entry) || entry[TRUST.claudeTrustKey] !== true) continue;
      if (p.absent) {
        delete entry[TRUST.claudeTrustKey];
        if (p.entryAbsent && Object.keys(entry).length === 0) delete projects[k];
      } else entry[TRUST.claudeTrustKey] = p.value;
      did = true;
    }
    return did;
  }, backupTo);
}

/** Undo of a Gemini trust edit. When IDX created the file and it is empty again, the file IDX made is removed (it held nothing). */
export function revertGeminiTrust(file: string, prior: Record<string, PriorValue>, backupTo: string, createdFile = false): boolean {
  if (!existsSync(file)) return false;
  const did = editJsonFile(file, (root) => {
    let changed = false;
    for (const [k, p] of Object.entries(prior)) {
      if (root[k] !== TRUST.geminiTrustValue) continue;
      if (p.absent) delete root[k]; else root[k] = p.value;
      changed = true;
    }
    return changed;
  }, backupTo);
  if (did && createdFile) { try { if (Object.keys(readJsonObject(file)).length === 0) unlinkSync(file); } catch { /* keep it */ } }
  return did;
}

/** Whether the folder is marked trusted in each CLI's file now (read only; for the first-run list of earlier changes). */
export function trustMarks(folder: string, rt: TrustRuntime = {}): { claude: string[]; gemini: string[] } {
  const out = { claude: [] as string[], gemini: [] as string[] };
  try {
    const projects = readJsonObject(claudeStatePath(rt)).projects;
    if (isObj(projects)) for (const k of claudeKeys(folder)) { const e = projects[k]; if (isObj(e) && e[TRUST.claudeTrustKey] === true) out.claude.push(k); }
  } catch { /* unreadable: nothing to show */ }
  try { const k = geminiKey(folder); if (readJsonObject(geminiTrustPath(rt))[k] === TRUST.geminiTrustValue) out.gemini.push(k); } catch { /* same */ }
  return out;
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
export function removeAllowRule(folder: string, rule: string, backupTo: string): boolean {
  return editJsonFile(localSettings(folder), (root) => {
    const perms = isObj(root.permissions) ? root.permissions : undefined;
    const allow = perms && Array.isArray(perms.allow) ? perms.allow : undefined;
    if (!perms || !allow || !allow.includes(rule)) return false;
    perms.allow = allow.filter((r) => r !== rule);
    return true;
  }, backupTo);
}
