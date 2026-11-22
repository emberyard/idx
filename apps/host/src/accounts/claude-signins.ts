import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ACCOUNTS } from '@idx/protocol/config';
import { CLAUDE_SIGNINS, classifyClaudeFolder, claudeSignInName } from '@idx/protocol/config-claude-signins';
import type { ClaudeSignInCandidate, FolderValidation } from '@idx/protocol/schemas';

/**
 * IDX-1340: Claude sign-ins already on this Mac, found WITHOUT reading any secret. It lists the home folder's entry names, keeps the
 * `.claude-<name>` folders, and lists each one's entry names to tell a Keychain slot (empty, or only the CLI's fallback login file)
 * from a Claude folder of its own. No file is ever opened. Symbolic links are skipped. Runs only when the person asks.
 */
export interface SignInFs {
  /** Entry names of a folder (with their types). Names only. */
  list(dir: string): Promise<Dirent[] | string[]>;
  /** Whether the path is a real folder, a link, a file, or missing (lstat). */
  kindOf(path: string): Promise<'dir' | 'link' | 'file' | 'missing'>;
}

export const realSignInFs: SignInFs = {
  list: (dir) => readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[]),
  kindOf: async (p) => {
    const st = await lstat(p).catch(() => undefined);
    if (!st) return 'missing';
    if (st.isSymbolicLink()) return 'link';
    return st.isDirectory() ? 'dir' : 'file';
  },
};

const nameOf = (e: Dirent | string): string => (typeof e === 'string' ? e : e.name);
const entryOf = (e: Dirent | string): { name: string; dir: boolean } => (typeof e === 'string' ? { name: e, dir: false } : { name: e.name, dir: e.isDirectory() });

/** The path as a shell writes it: `~` expanded and no trailing slash. Links are NOT resolved (the Keychain entry is a hash of this string). */
export function plainSlotPath(typed: string, home: string): string {
  const t = typed.trim();
  return resolve(t === '~' ? home : t.startsWith('~/') ? join(home, t.slice(2)) : t);
}

export interface UsedSlot { label: string; path: string }

export async function scanClaudeSignIns(o: { home: string; fs?: SignInFs; used: readonly UsedSlot[] }): Promise<ClaudeSignInCandidate[]> {
  const fs = o.fs ?? realSignInFs;
  const out: ClaudeSignInCandidate[] = [];
  const entries = await fs.list(o.home);
  for (const e of entries) {
    const folder = nameOf(e);
    const name = claudeSignInName(folder);
    if (!name) continue;
    const path = join(o.home, folder);
    if ((await fs.kindOf(path)) !== 'dir') continue;
    const kind = classifyClaudeFolder((await fs.list(path)).map(entryOf));
    if (!kind) continue;
    const usedBy = o.used.find((u) => u.path === path)?.label;
    out.push({ path, name, kind, ...(usedBy ? { usedBy } : {}) });
    if (out.length >= CLAUDE_SIGNINS.max) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The checks for a slot folder typed by hand. A `block` refuses it; names only, nothing is opened. */
export async function validateSlot(o: { typed: string; home: string; defaultConfigDir: string; used: readonly UsedSlot[]; fs?: SignInFs }): Promise<FolderValidation> {
  const fs = o.fs ?? realSignInFs;
  const C = CLAUDE_SIGNINS.copy;
  const checks: FolderValidation['checks'] = [];
  const typed = o.typed.trim();
  if (typed.split(/[\\/]/).includes('..')) {
    return { path: typed, ok: false, checks: [{ id: 'plain', state: 'block', text: ACCOUNTS.copy.folderDotDot }] };
  }
  const path = plainSlotPath(typed, o.home);
  const kind = await fs.kindOf(path);
  if (kind === 'missing') checks.push({ id: 'exists', state: 'block', text: C.missing });
  else if (kind === 'file') checks.push({ id: 'exists', state: 'block', text: C.notFolder });
  else if (kind === 'link') checks.push({ id: 'exists', state: 'block', text: C.isLink });
  else {
    checks.push({ id: 'exists', state: 'ok', text: C.exists });
    const entries = (await fs.list(path)).map(entryOf);
    const names = entries.map((e) => e.name);
    const looks = classifyClaudeFolder(entries);
    if (looks === 'config') checks.push({ id: 'looks', state: 'block', text: C.looksConfig });
    else if (looks === 'slot') checks.push({ id: 'looks', state: 'ok', text: names.length === 0 || names.every((n) => n === '.DS_Store') ? C.empty : C.fallback });
    else checks.push({ id: 'looks', state: 'warn', text: C.looksOther });
  }
  const def = plainSlotPath(o.defaultConfigDir, o.home);
  const taken = o.used.find((u) => u.path === path);
  if (path === def || path === o.home) checks.push({ id: 'free', state: 'block', text: C.isDefault });
  else if (taken) checks.push({ id: 'free', state: 'block', text: C.taken(taken.label) });
  else checks.push({ id: 'free', state: 'ok', text: C.free });
  return { path, ok: !checks.some((c) => c.state === 'block'), checks };
}
