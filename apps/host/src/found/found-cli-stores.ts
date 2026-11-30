import { open, opendir, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';
import { FOUND_FOLDERS, type FoundCli } from '@idx/protocol/config-found-folders';
import { isSafeSegment } from '@idx/protocol/safe-path';

/**
 * IDX-725: the folders each CLI remembers, read from the CLIs' OWN history stores (shapes: research/IDX-625/p0-capture.md §2 and §11).
 * Strictly read-only (opendir, stat, a bounded read of a file head), every read capped, every failure swallowed: a store that is missing,
 * a different shape or unreadable simply contributes nothing. Paths are returned as the CLI recorded them (not checked for existence here).
 */

export interface CliFolder { path: string; cli: FoundCli; lastAt: number | null }

const S = FOUND_FOLDERS.stores;

const readHead = async (file: string, bytes: number): Promise<string | null> => {
  try {
    const fh = await open(file, 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await fh.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally { await fh.close(); }
  } catch { return null; }
};

const mtime = async (p: string): Promise<number | null> => { try { return (await stat(p)).mtimeMs; } catch { return null; } };

/** Entry names of a directory, capped (a directory with a huge number of entries is cut, never read to the end). */
async function entries(dir: string, max: number): Promise<Array<{ name: string; isDir: boolean }>> {
  const out: Array<{ name: string; isDir: boolean }> = [];
  try {
    const d = await opendir(dir);
    try {
      for await (const e of d) {
        if (out.length >= max) break;
        out.push({ name: e.name, isDir: e.isDirectory() });
      }
    } finally { await d.close().catch(() => undefined); }
  } catch { /* missing or unreadable */ }
  return out;
}

/** The newest entry of `dir` (by mtime) that passes `want`, looking at no more than `max` entries. */
async function newest(dir: string, want: (e: { name: string; isDir: boolean }) => boolean, max = S.maxEntriesPerDir): Promise<{ name: string; at: number } | null> {
  let best: { name: string; at: number } | null = null;
  for (const e of await entries(dir, max)) {
    if (!want(e)) continue;
    const at = await mtime(join(dir, e.name));
    if (at !== null && (best === null || at > best.at)) best = { name: e.name, at };
  }
  return best;
}

const usable = (p: unknown): p is string => typeof p === 'string' && p.length > 1 && p.length < S.pathMaxChars && isAbsolute(p) && !p.includes('\0');

/** Claude Code: `~/.claude/projects/<cwd with / and . as ->/<session>.jsonl`; the directory name is lossy, so the folder is the `cwd` inside the newest transcript. */
async function claude(home: string, budget: { left: number }): Promise<CliFolder[]> {
  const root = join(home, FOUND_FOLDERS.cliStores.claude.projects);
  const out: CliFolder[] = [];
  for (const d of await entries(root, S.maxDirs)) {
    if (budget.left-- <= 0) break;
    if (!d.isDir) continue;
    const dir = join(root, d.name);
    const latest = await newest(dir, (e) => !e.isDir && e.name.endsWith('.jsonl'));
    if (!latest) continue;
    const head = await readHead(join(dir, latest.name), S.headBytes);
    const m = head === null ? null : /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(head);
    if (!m) continue;
    let cwd: unknown;
    try { cwd = JSON.parse(`"${m[1]}"`); } catch { continue; }
    if (usable(cwd)) out.push({ path: normalize(cwd), cli: 'claude', lastAt: latest.at });
  }
  return out;
}

/** Gemini CLI: `~/.gemini/projects.json` maps a folder to a slug; the slug's `tmp/<slug>/chats` holds the sessions. */
async function gemini(home: string, budget: { left: number }): Promise<CliFolder[]> {
  const C = FOUND_FOLDERS.cliStores.gemini;
  const text = await readHead(join(home, C.projectsFile), S.jsonBytes);
  if (text === null) return [];
  let obj: unknown;
  try { obj = JSON.parse(text); } catch { return []; }
  const map = obj && typeof obj === 'object' && 'projects' in obj && (obj as { projects: unknown }).projects && typeof (obj as { projects: unknown }).projects === 'object' ? (obj as { projects: Record<string, unknown> }).projects : (obj as Record<string, unknown>);
  const out: CliFolder[] = [];
  for (const [path, slug] of Object.entries(map ?? {})) {
    if (budget.left-- <= 0) break;
    if (!usable(path)) continue;
    let at: number | null = null;
    if (isSafeSegment(slug) && /^[\w.-]+$/.test(slug)) { // IDX-1366: the pattern alone let `..` through
      const chats = join(home, C.tmp, slug, 'chats');
      const latest = await newest(chats, (e) => !e.isDir);
      at = latest?.at ?? (await mtime(join(home, C.tmp, slug)));
    }
    out.push({ path: normalize(path), cli: 'gemini', lastAt: at });
  }
  return out;
}

/** Grok: `~/.grok/sessions/<percent-encoded cwd>/<session>/`. */
async function grok(home: string, budget: { left: number }): Promise<CliFolder[]> {
  const root = join(home, FOUND_FOLDERS.cliStores.grok.sessions);
  const out: CliFolder[] = [];
  for (const d of await entries(root, S.maxDirs)) {
    if (budget.left-- <= 0) break;
    if (!d.isDir) continue;
    let path: string;
    try { path = decodeURIComponent(d.name); } catch { continue; }
    if (!usable(path)) continue;
    const latest = await newest(join(root, d.name), (e) => e.isDir);
    out.push({ path: normalize(path), cli: 'grok', lastAt: latest?.at ?? (await mtime(join(root, d.name))) });
  }
  return out;
}

/** Cursor: `~/.cursor/chats/<md5 of cwd>/<session>/meta.json` carries `cwd`. */
async function cursor(home: string, budget: { left: number }): Promise<CliFolder[]> {
  const root = join(home, FOUND_FOLDERS.cliStores.cursor.chats);
  const out: CliFolder[] = [];
  for (const d of await entries(root, S.maxDirs)) {
    if (budget.left-- <= 0) break;
    if (!d.isDir) continue;
    const dir = join(root, d.name);
    const latest = await newest(dir, (e) => e.isDir);
    if (!latest) continue;
    const head = await readHead(join(dir, latest.name, 'meta.json'), S.metaBytes);
    if (head === null) continue;
    let cwd: unknown;
    try { cwd = (JSON.parse(head) as { cwd?: unknown }).cwd; } catch { const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(head); try { cwd = m ? JSON.parse(`"${m[1]}"`) : undefined; } catch { cwd = undefined; } }
    if (usable(cwd)) out.push({ path: normalize(cwd), cli: 'cursor', lastAt: latest.at });
  }
  return out;
}

/** Antigravity (agy): `cache/last_conversations.json` maps a workspace folder to its last conversation id. */
async function antigravity(home: string, budget: { left: number }): Promise<CliFolder[]> {
  const C = FOUND_FOLDERS.cliStores.antigravity;
  const file = join(home, C.lastFile);
  const text = await readHead(file, S.jsonBytes);
  if (text === null) return [];
  let obj: unknown;
  try { obj = JSON.parse(text); } catch { return []; }
  if (!obj || typeof obj !== 'object') return [];
  const fileAt = await mtime(file);
  const out: CliFolder[] = [];
  for (const [path, id] of Object.entries(obj as Record<string, unknown>)) {
    if (budget.left-- <= 0) break;
    if (!usable(path)) continue;
    const cid = typeof id === 'string' ? id : id && typeof id === 'object' && typeof (id as { id?: unknown }).id === 'string' ? (id as { id: string }).id : null;
    const at = cid && /^[\w.-]+$/.test(cid) ? await mtime(join(home, C.conversations, `${cid}.db`)) : null;
    out.push({ path: normalize(path), cli: 'antigravity', lastAt: at ?? fileAt });
  }
  return out;
}

/** Every folder every CLI remembers, newest first, one row per (folder, CLI). Never throws. */
export async function readCliFolders(home: string, opts: { pause?: () => Promise<void>; isStopped?: () => boolean } = {}): Promise<CliFolder[]> {
  const all: CliFolder[] = [];
  for (const read of [claude, gemini, grok, cursor, antigravity]) {
    if (opts.isStopped?.()) break;
    try { all.push(...await read(home, { left: S.maxFolders })); } catch { /* one store failing never stops the others */ }
    await opts.pause?.();
  }
  const best = new Map<string, CliFolder>();
  for (const f of all) {
    const key = `${f.cli}\0${f.path}`;
    const cur = best.get(key);
    if (!cur || (f.lastAt ?? 0) > (cur.lastAt ?? 0)) best.set(key, f);
  }
  return [...best.values()].sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)).slice(0, FOUND_FOLDERS.cards.maxCliFolders);
}
