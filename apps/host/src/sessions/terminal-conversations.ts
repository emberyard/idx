/**
 * Ticket 1977, the whole rule (the host applies it; nothing here writes a transcript or deletes anything):
 *  A. Back from a terminal, the chat continues what the person's own CLI in its tab had open (its note, or its hook), and reads it in.
 *  B. A conversation another chat has, has had, or has open in its tab is never followed, offered or linked.
 *  C. A chat whose conversation exists is never refused or nagged; one quiet note only when a prompt went elsewhere during this stay.
 *  D. No conversation on disk and a prompt once sent in a terminal: ask first (pick one, or a new one); messages meanwhile wait, unsent.
 *  E. A `/clear` with nothing after it starts clean; the first thing written ends that.
 */
import { execFile } from 'node:child_process';
import { open, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { TERMINAL_CONVERSATION } from '@idx/protocol/config';
import { isPlainSessionId, transcriptFilePath } from './transcript-file.js';

/** `words` is empty when the first words were not found (a huge first line, only commands): time and size name it then. */
export interface TerminalConversation { id: string; startedAt: number; lastAt: number; words: string; bytes: number }

interface Line { type?: unknown; entrypoint?: unknown; isSidechain?: unknown; isMeta?: unknown; timestamp?: unknown; message?: { content?: unknown } }

/** A conversation typed at a terminal, read from the head of its file only. `any`: also one a program or the chat view began. */
export async function readHead(file: string, any = false): Promise<TerminalConversation | undefined> {
  const id = file.slice(file.lastIndexOf('/') + 1, -'.jsonl'.length);
  if (!isPlainSessionId(id)) return undefined;
  let handle;
  try {
    handle = await open(file, 'r');
    const { mtimeMs, birthtimeMs, size } = await handle.stat();
    let startedAt = NaN;
    let talked = false;
    const found = (words: string): TerminalConversation => ({ id, startedAt: Number.isNaN(startedAt) ? birthtimeMs : startedAt, lastAt: mtimeMs, words, bytes: size });
    const chunk = Buffer.alloc(TERMINAL_CONVERSATION.chunkBytes);
    let rest: Buffer[] = [];
    for (let at = 0; at < TERMINAL_CONVERSATION.headBytes;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, at);
      if (bytesRead === 0) break;
      at += bytesRead;
      let from = 0;
      for (let nl = chunk.indexOf(10); nl >= 0 && nl < bytesRead; nl = chunk.indexOf(10, from)) {
        const line = Buffer.concat([...rest, chunk.subarray(from, nl)]).toString('utf8');
        rest = [];
        from = nl + 1;
        let o: Line;
        try { o = JSON.parse(line) as Line; } catch { continue; }
        if (!any && typeof o.entrypoint === 'string' && o.entrypoint !== 'cli') return undefined;
        const ts = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
        if ((o.type !== 'user' && o.type !== 'assistant') || o.isSidechain === true || o.isMeta === true) continue;
        talked = true;
        if (Number.isNaN(startedAt)) startedAt = ts;
        if (o.type !== 'user') continue;
        const c = o.message?.content;
        const text = typeof c === 'string' ? c : Array.isArray(c) ? (c as Array<{ type?: string; text?: string }>).map((p) => (p.type === 'text' ? p.text ?? '' : '')).join(' ') : '';
        // Pasted text is wrapped in a tag of its own: it is the person's message. Any other tag is the app's or the CLI's.
        const words = text.replace(/<\/?pasted_content\b[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        if (words !== '' && !words.startsWith('<')) return found(words.slice(0, TERMINAL_CONVERSATION.wordsChars));
      }
      rest.push(Buffer.from(chunk.subarray(from, bytesRead)));
    }
    // A line longer than the head (or one still being written): what its start says.
    const cut = Buffer.concat(rest).subarray(0, TERMINAL_CONVERSATION.chunkBytes).toString('utf8');
    const entry = /"entrypoint"\s*:\s*"([^"]*)"/.exec(cut)?.[1];
    if (!any && entry !== undefined && entry !== 'cli') return undefined;
    if (/"type"\s*:\s*"(user|assistant)"/.test(cut)) talked = true;
    return talked ? found('') : undefined;
  } catch { return undefined; } finally { await handle?.close(); }
}

/**
 * The terminal conversations of a folder written since `from`, across every account folder (linked folders are read once), newest first.
 * `skip` (ids of other chats) is left out before anything is read. `capped` = there were more files than are looked at: not sure.
 */
export async function folderConversations(configDirs: readonly string[], cwd: string, from: number, skip: ReadonlySet<string> = new Set()): Promise<{ list: TerminalConversation[]; capped: boolean }> {
  const folders = new Set<string>();
  for (const d of configDirs) {
    try { folders.add(await realpath(dirname(transcriptFilePath(d, cwd, 'x')))); } catch { /* this account has none for the folder */ }
  }
  const files: Array<{ file: string; at: number }> = [];
  for (const folder of folders) {
    for (const name of await readdir(folder).catch(() => [] as string[])) {
      if (!name.endsWith('.jsonl') || skip.has(name.slice(0, -'.jsonl'.length))) continue;
      const file = join(folder, name);
      const at = (await stat(file).catch(() => undefined))?.mtimeMs;
      if (at !== undefined && at >= from) files.push({ file, at });
    }
  }
  files.sort((a, b) => b.at - a.at);
  const list: TerminalConversation[] = [];
  for (const f of files.slice(0, TERMINAL_CONVERSATION.maxFiles)) {
    const head = await readHead(f.file);
    if (head && !list.some((c) => c.id === head.id)) list.push(head);
  }
  return { list, capped: files.length > TERMINAL_CONVERSATION.maxFiles };
}

interface Proc { pid: number; foreground: boolean; started: string }

/** `root` and every process under it, nearest first. Start times in UTC, as the CLI writes them in its own note. */
function processTree(root: number): Promise<Proc[]> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-A', '-o', 'pid=,ppid=,stat=,lstart='], { timeout: TERMINAL_CONVERSATION.psTimeoutMs, maxBuffer: 8 * 1024 * 1024, env: { LC_ALL: 'C', TZ: 'UTC' } }, (err, out) => {
      if (err) { resolve([]); return; }
      const all = new Map<number, Proc>();
      const kids = new Map<number, number[]>();
      for (const line of out.split('\n')) {
        const [pid, ppid, stat, ...started] = line.trim().split(/\s+/);
        if (!pid || !ppid || !stat) continue;
        all.set(Number(pid), { pid: Number(pid), foreground: stat.includes('+'), started: started.join(' ') });
        kids.set(Number(ppid), [...(kids.get(Number(ppid)) ?? []), Number(pid)]);
      }
      const tree = [root];
      for (let i = 0; i < tree.length; i += 1) tree.push(...(kids.get(tree[i]!) ?? []));
      resolve(tree.flatMap((p) => all.get(p) ?? []));
    });
  });
}

/**
 * The conversation the Claude in front in a tab says it has open (`<config>/sessions/<pid>.json`, the CLI's own note about itself), when it
 * works in `cwd`. Only a CLI a person typed to (never a helper, `claude -p` or an SDK run it started), and only when the note is that
 * process's own (a pid is used again). Undefined when nothing fits: never a guess.
 */
export async function tabConversation(configDirs: readonly string[], cwd: string, shellPid: number): Promise<string | undefined> {
  const real = (p: string): Promise<string> => realpath(p).then((r) => r.normalize('NFC'), () => p.normalize('NFC'));
  const here = await real(cwd);
  const found: Array<{ id: string; foreground: boolean }> = [];
  for (const proc of await processTree(shellPid)) {
    for (const dir of configDirs) {
      try {
        const o = JSON.parse(await readFile(join(dir, 'sessions', `${proc.pid}.json`), 'utf8')) as { sessionId?: unknown; cwd?: unknown; kind?: unknown; entrypoint?: unknown; procStart?: unknown };
        if (o.entrypoint !== 'cli' || o.kind !== 'interactive') continue;
        if (typeof o.procStart === 'string' && o.procStart.split(/\s+/).join(' ') !== proc.started) continue;
        if (typeof o.sessionId === 'string' && isPlainSessionId(o.sessionId) && typeof o.cwd === 'string' && await real(o.cwd) === here) found.push({ id: o.sessionId, foreground: proc.foreground });
      } catch { /* not a Claude process of this folder */ }
    }
  }
  return (found.find((f) => f.foreground) ?? found[0])?.id;
}
