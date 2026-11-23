import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { appendFile, cp, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { KEEP_STORES } from '@idx/protocol/config';
import { isSafeSegment, joinInside } from '@idx/protocol/safe-path';

/**
 * IDX-108 Keep as project: the CLIs keep each chat under the folder it ran in, so when a sandbox's folder moves, their
 * stores move with it or the chats stop resuming. Read from the shipped bundles (Claude Code 2.1.283–2.1.296 / Agent SDK
 * 0.3.296; Gemini CLI 0.64.0):
 *
 * Claude Code: transcripts live in `<config dir>/projects/<key>/<session id>.jsonl` (+ a `<session id>/` sidecar folder
 * and the project's auto-memory `memory/`). `<key>` is the folder's realpath (NFC) with every non-alphanumeric
 * character turned into `-`; past 200 characters it is cut and a hash of the path is appended. The CLI realpaths its
 * cwd, so a symlink left at the old path does NOT help: the files must move. We do exactly what the CLI's own
 * `relocateSessionTranscript` does (`/cd`, worktrees): set aside a file already at the destination, rename the
 * transcript and its sidecar, append a `{"type":"relocated", relocatedCwd}` stamp, and never rewrite old `cwd` lines.
 *
 * Gemini CLI: `<home>/.gemini/projects.json` maps `path.resolve(cwd)` (not realpath'd) to a slug; the chats live in
 * `tmp/<slug>/` and `history/<slug>/`, each marked with a `.project_root` file naming the folder. A marker naming
 * another path makes the CLI claim a new slug (the chats would split), so the registry key and both markers move.
 */

/** Claude Code's projects-dir key for a folder (its realpath). Same as the CLI's `bt()` / SDK `bt()`. */
export function claudeProjectKey(realPath: string): string {
  const key = realPath.replace(/[^a-zA-Z0-9]/g, '-');
  if (key.length <= KEEP_STORES.claudeKeyMax) return key;
  let h = 0;
  for (let i = 0; i < realPath.length; i++) h = ((h << 5) - h + realPath.charCodeAt(i)) | 0;
  return `${key.slice(0, KEEP_STORES.claudeKeyMax)}-${Math.abs(h).toString(KEEP_STORES.claudeKeyHashRadix)}`;
}

const isDir = (p: string): boolean => statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;

/** Rename, or copy + delete across volumes (never a copy left behind: two copies make the CLI's id scan give up). */
async function move(src: string, dest: string): Promise<void> {
  try {
    await rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    await cp(src, dest, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    await rm(src, { recursive: true, force: true });
  }
}

/** Something already at `dest` is set aside (`<name>.superseded-<ts>`), never overwritten: the CLI does the same. */
async function setAside(dest: string, now: number): Promise<void> {
  if (existsSync(dest)) await rename(dest, `${dest}${KEEP_STORES.supersededInfix}${now}`);
}

/** The cwd a transcript ran in: its last relocation stamp, else its first line's `cwd`. */
function transcriptCwd(file: string): string | undefined {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch { return undefined; }
  const lines = text.split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"relocatedCwd"')) continue;
    try { const v = JSON.parse(lines[i]!) as { type?: string; relocatedCwd?: unknown }; if (v.type === 'relocated' && typeof v.relocatedCwd === 'string') return v.relocatedCwd; } catch { /* skip */ }
  }
  for (const line of lines.slice(0, KEEP_STORES.headLines)) {
    try { const v = JSON.parse(line) as { cwd?: unknown }; if (typeof v.cwd === 'string') return v.cwd; } catch { /* skip */ }
  }
  return undefined;
}

export interface ClaudeMoveResult { moved: string[] }

/**
 * Moves every Claude Code chat that ran in `oldReal` (or a folder inside it) to the key of the same place under
 * `newReal`, in one `projects` root. Both paths are realpaths. Idempotent: nothing left under the old key = nothing done.
 */
export async function moveClaudeStore(projectsRoot: string, oldReal: string, newReal: string, now: number): Promise<ClaudeMoveResult> {
  const moved: string[] = [];
  if (!isDir(projectsRoot)) return { moved };
  const oldKey = claudeProjectKey(oldReal);
  // The folder itself, plus keys of folders inside it (a terminal chat started in a subfolder): `<oldKey>-…`, checked by cwd.
  const dirs = readdirSync(projectsRoot).filter((d) => d === oldKey || d.startsWith(`${oldKey}-`));
  for (const dir of dirs) {
    const from = join(projectsRoot, dir);
    if (!isDir(from)) continue;
    for (const name of await readdir(from)) {
      if (!name.endsWith('.jsonl')) continue;
      const file = join(from, name);
      const cwd = dir === oldKey ? oldReal : transcriptCwd(file);
      if (cwd === undefined || (cwd !== oldReal && !cwd.startsWith(`${oldReal}${sep}`))) continue;
      const newCwd = `${newReal}${cwd.slice(oldReal.length)}`;
      const to = join(projectsRoot, claudeProjectKey(newCwd));
      await mkdir(to, { recursive: true, mode: KEEP_STORES.dirMode });
      const id = name.slice(0, -'.jsonl'.length);
      await setAside(join(to, name), now);
      await move(file, join(to, name));
      if (isDir(join(from, id))) { await setAside(join(to, id), now); await move(join(from, id), join(to, id)); }
      await appendFile(join(to, name), `${JSON.stringify({ type: 'relocated', sessionId: id, relocatedCwd: newCwd })}\n`);
      moved.push(id);
    }
    // The project's auto-memory follows the folder unless the new place already has its own.
    const memory = join(from, KEEP_STORES.claudeMemoryDir);
    if (dir === oldKey && isDir(memory)) {
      const to = join(projectsRoot, claudeProjectKey(newReal));
      await mkdir(to, { recursive: true, mode: KEEP_STORES.dirMode });
      if (!existsSync(join(to, KEEP_STORES.claudeMemoryDir))) await move(memory, join(to, KEEP_STORES.claudeMemoryDir));
    }
    await rmdir(from).catch(() => undefined); // only when empty: anything we did not recognise stays
  }
  return { moved };
}

/**
 * Re-points Gemini CLI's registry entry for `oldPath` to `newPath` (same slug, so every chat stays where it is) and
 * rewrites the slug's `.project_root` markers. Paths are exactly what IDX sends the CLI as cwd (`path.resolve`, not
 * realpath). Returns the slug, or undefined when this home never ran the folder.
 */
export async function moveGeminiStore(geminiDir: string, oldPath: string, newPath: string): Promise<string | undefined> {
  const registry = join(geminiDir, KEEP_STORES.geminiRegistry);
  if (!existsSync(registry)) return undefined;
  const raw = JSON.parse(await readFile(registry, 'utf8')) as { projects?: Record<string, string> } & Record<string, unknown>;
  const projects = raw.projects ?? {};
  const slug = projects[oldPath];
  if (typeof slug !== 'string') return undefined;
  const { [oldPath]: _old, ...rest } = projects;
  const next = { ...raw, projects: { ...rest, [newPath]: slug } };
  // Write-then-rename: a reader never sees half a registry.
  const tmp = `${registry}.idx-${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`);
  await rename(tmp, registry);
  for (const area of KEEP_STORES.geminiMarkedAreas) {
    // IDX-1366: the slug is a folder name another program wrote; `..` would rewrite a file above the area.
    const marker = isSafeSegment(slug) ? joinInside(join(geminiDir, area), slug, KEEP_STORES.geminiMarker) : null;
    if (marker !== null && existsSync(marker)) await writeFile(marker, newPath);
  }
  return slug;
}
