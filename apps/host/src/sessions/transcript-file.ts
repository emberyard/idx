import { createReadStream, realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { KEEP_STORES } from '@idx/protocol/config';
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
