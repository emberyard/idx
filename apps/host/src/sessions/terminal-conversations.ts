/**
 * Ticket 1977: which Claude conversation a terminal tab really used. Read-only: nothing here writes a transcript or deletes anything.
 */
import { execFile } from 'node:child_process';
import { open, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { TERMINAL_CONVERSATION } from '@idx/protocol/config';
import { isPlainSessionId, transcriptFilePath } from './transcript-file.js';

export interface TerminalConversation { id: string; startedAt: number; lastAt: number; words: string }

/** A conversation typed at a terminal (never one a program started): its first words and when, from the head of the file only. */
export async function readHead(file: string): Promise<TerminalConversation | undefined> {
  const id = file.slice(file.lastIndexOf('/') + 1, -'.jsonl'.length);
  if (!isPlainSessionId(id)) return undefined;
  let handle;
  try {
    handle = await open(file, 'r');
    const { mtimeMs } = await handle.stat();
    const buf = Buffer.alloc(TERMINAL_CONVERSATION.headBytes);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    for (const line of buf.toString('utf8', 0, bytesRead).split('\n')) {
      let o: { type?: unknown; entrypoint?: unknown; isSidechain?: unknown; isMeta?: unknown; timestamp?: unknown; message?: { content?: unknown } };
      try { o = JSON.parse(line) as typeof o; } catch { continue; }
      if (o.type !== 'user' || o.isSidechain === true || o.isMeta === true) continue;
      if (o.entrypoint !== undefined && o.entrypoint !== 'cli') return undefined;
      const c = o.message?.content;
      const text = typeof c === 'string' ? c : Array.isArray(c) ? (c as Array<{ type?: string; text?: string }>).map((p) => (p.type === 'text' ? p.text ?? '' : '')).join(' ') : '';
      // Pasted text is wrapped in a tag of its own: it is the person's message. Any other tag is the app's or the CLI's.
      const words = text.replace(/<\/?pasted_content\b[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      const startedAt = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
      if (words === '' || words.startsWith('<') || Number.isNaN(startedAt)) continue;
      return { id, startedAt, lastAt: mtimeMs, words: words.slice(0, TERMINAL_CONVERSATION.wordsChars) };
    }
  } catch { return undefined; } finally { await handle?.close(); }
  return undefined;
}

/** The terminal conversations of a folder written since `from`, across every account folder (linked folders are read once). */
export async function folderConversations(configDirs: readonly string[], cwd: string, from: number): Promise<TerminalConversation[]> {
  const folders = new Set<string>();
  for (const d of configDirs) {
    try { folders.add(await realpath(dirname(transcriptFilePath(d, cwd, 'x')))); } catch { /* this account has none for the folder */ }
  }
  const files: Array<{ file: string; at: number }> = [];
  for (const folder of folders) {
    for (const name of await readdir(folder).catch(() => [] as string[])) {
      if (!name.endsWith('.jsonl')) continue;
      const file = join(folder, name);
      const at = (await stat(file).catch(() => undefined))?.mtimeMs;
      if (at !== undefined && at >= from) files.push({ file, at });
    }
  }
  files.sort((a, b) => b.at - a.at);
  const out: TerminalConversation[] = [];
  for (const f of files.slice(0, TERMINAL_CONVERSATION.maxFiles)) {
    const head = await readHead(f.file);
    if (head && !out.some((c) => c.id === head.id)) out.push(head);
  }
  return out;
}

/** `root` and every process under it. */
function processTree(root: number): Promise<number[]> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-A', '-o', 'pid=,ppid='], { timeout: TERMINAL_CONVERSATION.psTimeoutMs }, (err, out) => {
      if (err) { resolve([]); return; }
      const kids = new Map<number, number[]>();
      for (const line of out.split('\n')) {
        const [pid, ppid] = line.trim().split(/\s+/).map(Number);
        if (pid && ppid) kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
      }
      const tree = [root];
      for (let i = 0; i < tree.length; i += 1) tree.push(...(kids.get(tree[i]!) ?? []));
      resolve(tree);
    });
  });
}

/**
 * The conversation the Claude running in a tab says it has open (`<config>/sessions/<pid>.json`, the CLI's own note about itself), when it
 * works in `cwd`. Undefined when nothing runs there or the CLI keeps no such note: never a guess.
 */
export async function tabConversation(configDirs: readonly string[], cwd: string, shellPid: number): Promise<string | undefined> {
  const real = (p: string): Promise<string> => realpath(p).then((r) => r.normalize('NFC'), () => p.normalize('NFC'));
  const here = await real(cwd);
  // The deepest process first: a `claude` started by hand inside a shell inside the tab is the one on screen.
  for (const pid of (await processTree(shellPid)).reverse()) {
    for (const dir of configDirs) {
      try {
        const o = JSON.parse(await readFile(join(dir, 'sessions', `${pid}.json`), 'utf8')) as { sessionId?: unknown; cwd?: unknown; kind?: unknown };
        if (typeof o.sessionId === 'string' && isPlainSessionId(o.sessionId) && typeof o.cwd === 'string' && o.kind !== 'bg' && await real(o.cwd) === here) return o.sessionId;
      } catch { /* not a Claude process of this folder */ }
    }
  }
  return undefined;
}
