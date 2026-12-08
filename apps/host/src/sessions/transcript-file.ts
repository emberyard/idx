import { createReadStream, existsSync, realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { CLAUDE_TRANSCRIPT_MODES, KEEP_STORES, type PermissionModeId } from '@idx/protocol/config';
import { claudeProjectKey } from '../projects/keep-stores.js';

/**
 * IDX-375: what Claude Code has on disk for a conversation id.
 *  - `none`: no transcript file, so `claude --session-id <id>` can start it.
 *  - `empty`: the file exists (the CLI writes mode / hook / last-prompt lines as soon as it starts) but holds no user or
 *    assistant record. `--session-id` refuses it ("already in use") and `--resume` finds no conversation: the id is burnt.
 *  - `conversation`: there is something to resume.
 */
export type TranscriptFileState = 'none' | 'empty' | 'conversation';

export type TerminalLaunchDecision = 'resume' | 'start-same-id' | 'start-new-id';

/** Where the CLI keeps `<id>.jsonl` for a folder (the realpath of the folder, NFC; see keep-stores.ts). */
export function transcriptFilePath(configDir: string, cwd: string, providerSessionId: string): string {
  let real = cwd;
  try { real = realpathSync(cwd); } catch { /* a folder that is gone: the plain path */ }
  return join(configDir, KEEP_STORES.claudeProjectsDir, claudeProjectKey(real.normalize('NFC')), `${providerSessionId}.jsonl`);
}

/** IDX-1675: a conversation id that is safe to use as a file name: letters, digits, `-` and `_` only (no slash, dot, NUL or space). */
export function isPlainSessionId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
}

/** IDX-1675: `file` resolves to a place strictly inside `dir`. */
export function isInsideDir(dir: string, file: string): boolean {
  const base = resolve(dir);
  const target = resolve(file);
  return target.startsWith(base.endsWith(sep) ? base : base + sep);
}

const CONVERSATION_LINE = /"type"\s*:\s*"(user|assistant)"/;

/** Streams the file and stops at the first user or assistant record, so a 50 MB conversation costs one line. */
export async function transcriptFileState(configDir: string, cwd: string, providerSessionId: string): Promise<TranscriptFileState> {
  const file = transcriptFilePath(configDir, cwd, providerSessionId);
  try {
    if (!(await stat(file)).isFile()) return 'none';
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return 'none';
    return 'conversation'; // unreadable: unknown, let the CLI say so (never mint a second id for a conversation that may exist)
  }
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!CONVERSATION_LINE.test(line)) continue;
      try {
        const type = (JSON.parse(line) as { type?: unknown }).type;
        if (type === 'user' || type === 'assistant') return 'conversation';
      } catch { /* a cut line: keep looking */ }
    }
    return 'empty';
  } catch {
    return 'conversation';
  } finally {
    lines.close();
    stream.destroy();
  }
}

/**
 * A chat with nothing said in IDX (no message, no transcript mark) is opened in a terminal. `sdkKnows`: the Agent SDK
 * lists the conversation (used when the file is not where we look, for example a very long folder name).
 */
export function decideTerminalLaunch(file: TranscriptFileState, sdkKnows: boolean): TerminalLaunchDecision {
  if (file === 'conversation') return 'resume';
  if (file === 'empty') return 'start-new-id';
  return sdkKnows ? 'resume' : 'start-same-id';
}

const MODE_LINE = /"type"\s*:\s*"permission-mode"/;

/**
 * IDX-178: the mode of the LAST `permission-mode` line (what Shift+Tab left the CLI in), as an IDX mode id. Null when the file has none, is
 * unreadable, or names a mode IDX does not know. Read-only; a cut line is skipped.
 */
export async function transcriptPermissionMode(configDir: string, cwd: string, providerSessionId: string): Promise<PermissionModeId | null> {
  const stream = createReadStream(transcriptFilePath(configDir, cwd, providerSessionId), { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let last: PermissionModeId | null = null;
  try {
    for await (const line of lines) {
      if (!MODE_LINE.test(line)) continue;
      try {
        const r = JSON.parse(line) as { type?: unknown; permissionMode?: unknown };
        if (r.type !== 'permission-mode' || typeof r.permissionMode !== 'string') continue;
        const mode = Object.hasOwn(CLAUDE_TRANSCRIPT_MODES, r.permissionMode) ? CLAUDE_TRANSCRIPT_MODES[r.permissionMode]! : null;
        if (mode !== null) last = mode;
      } catch { /* a cut line */ }
    }
  } catch { return last; } finally {
    lines.close();
    stream.destroy();
  }
  return last;
}

/**
 * IDX-1667: the Agent SDK's session readers take no config folder: they read `CLAUDE_CONFIG_DIR` (else ~/.claude) of the host process
 * at the moment of the call (resolved before the call's first await). These fns run each call with that variable set to `configDir`
 * and put it back before any await, so nothing else in the host ever sees the changed value. Read-only.
 */
export function scopedSessionFns<T extends object>(base: T, configDir: string): T {
  const out: Record<string, unknown> = {};
  for (const [k, fn] of Object.entries(base)) {
    if (typeof fn !== 'function') continue;
    out[k] = (...args: unknown[]) => {
      const had = Object.prototype.hasOwnProperty.call(process.env, 'CLAUDE_CONFIG_DIR');
      const prev = process.env.CLAUDE_CONFIG_DIR;
      process.env.CLAUDE_CONFIG_DIR = configDir;
      try { return (fn as (...a: unknown[]) => unknown)(...args); } finally {
        if (had) process.env.CLAUDE_CONFIG_DIR = prev; else delete process.env.CLAUDE_CONFIG_DIR;
      }
    };
  }
  return out as T;
}

/** IDX-1667: the first of `dirs` (the chat's own account first) that holds `<id>.jsonl` for this folder, or undefined. Read-only. */
export function findTranscriptDir(dirs: readonly string[], cwd: string, providerSessionId: string): string | undefined {
  return dirs.find((d) => existsSync(transcriptFilePath(d, cwd, providerSessionId)));
}
