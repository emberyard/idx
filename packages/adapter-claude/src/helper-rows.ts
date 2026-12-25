/**
 * Ticket 1998: the helpers' steps of a conversation, read from where they were left. The SDK's sub-agent reader walks the whole folder once
 * PER helper and reads every file whole, on every read-back: with hundreds of workflow helpers that was most of a core. Here: one walk, only
 * the bytes added since the last stored read, and nothing for a helper with no Agent call to hang under (its rows were dropped anyway).
 */
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { findTranscript } from './transcript-read.js';

/** Per helper file: how far it has been read and stored, and the Agent call it runs under (null = none, never read). */
export type HelperSeen = Map<string, { offset: number; toolUseId: string | null }>;

export interface HelperRows { rows: SessionMessage[]; /** The rows are stored: they are not read again. */ stored: () => void }

async function helperFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    if (e.isDirectory()) out.push(...await helperFiles(join(dir, e.name)));
    else if (e.name.startsWith('agent-') && e.name.endsWith('.jsonl')) out.push(join(dir, e.name));
  }
  return out;
}

/** Undefined = the meta file is not readable yet (ask again later). */
async function callOf(file: string): Promise<string | null | undefined> {
  try {
    const meta = JSON.parse(await readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) as { toolUseId?: unknown };
    return typeof meta.toolUseId === 'string' ? meta.toolUseId : null;
  } catch { return undefined; }
}

export async function readHelperRows(sid: string, opts: { dir?: string | undefined; seen?: HelperSeen | undefined; max: number }): Promise<HelperRows> {
  // Read before the first await: the caller points this at the chat's account folder only for the moment of the call.
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const seen: HelperSeen = opts.seen ?? new Map();
  const next: HelperSeen = new Map();
  const rows: SessionMessage[] = [];
  const main = await findTranscript(configDir, sid, opts.dir);
  const files = main ? await helperFiles(join(main.replace(/\.jsonl$/, ''), 'subagents')) : [];
  const wanted: Array<{ file: string; offset: number; toolUseId: string }> = [];
  for (const file of files) {
    const had = seen.get(file);
    const toolUseId = had ? had.toolUseId : await callOf(file);
    if (toolUseId === undefined) continue;
    if (toolUseId === null) { if (!had) next.set(file, { offset: 0, toolUseId }); continue; }
    wanted.push({ file, offset: had?.offset ?? 0, toolUseId });
  }
  for (const w of wanted.slice(-opts.max)) {
    const size = (await stat(w.file).catch(() => undefined))?.size;
    if (size === undefined || size === w.offset) continue;
    const from = size < w.offset ? 0 : w.offset;
    const buf = Buffer.alloc(size - from);
    const handle = await open(w.file, 'r').catch(() => undefined);
    if (!handle) continue;
    let read = 0;
    try { read = (await handle.read(buf, 0, buf.length, from)).bytesRead; } finally { await handle.close(); }
    const end = buf.lastIndexOf(10, read - 1) + 1; // a line still being written is read next time
    if (read === 0 || end === 0) continue;
    for (const line of buf.toString('utf8', 0, end).split('\n')) {
      if (!line) continue;
      try {
        const row = JSON.parse(line) as { type?: unknown };
        if (row.type === 'assistant' || row.type === 'user') rows.push({ ...row, parent_tool_use_id: w.toolUseId } as unknown as SessionMessage);
      } catch { /* a cut line */ }
    }
    next.set(w.file, { offset: from + end, toolUseId: w.toolUseId });
  }
  return { rows, stored: () => { for (const [k, v] of next) seen.set(k, v); } };
}
