/**
 * Ticket 1983: reading a long Claude conversation back without stopping the host. A small transcript goes to the Agent SDK as before. A large
 * one is either read from its end only (the caller says where it last read to) or in a worker thread (`transcript-worker.ts`), one at a time.
 */
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { open, readdir, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { getSessionMessages, type SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { TRANSCRIPT_READ } from '@idx/protocol/config';
import { TRANSCRIPT_WORKER } from './transcript-worker.js';

export interface ReadHints {
  /** Rows before the reply that holds this entry may come back with their long texts cut: the caller only counts them. */
  from?: string | undefined;
  /** Only ids and order are wanted: no long text is put back. */
  bare?: boolean | undefined;
  /** Where the caller last read to: when what was added simply follows it, only the end of the file is read. */
  since?: { fileSize: number; leaf: string | null } | undefined;
  /** Called once when the read is taking long, and again (false) when it is over. */
  onSlow?: ((slow: boolean) => void) | undefined;
}
export type ReadOptions = NonNullable<Parameters<typeof getSessionMessages>[1]> & ReadHints;

/** What a read says about its rows. */
export type Rows = SessionMessage[] & {
  /** The index from which rows are whole (0 = all). Earlier ones only carry their ids. */
  wholeFrom?: number | undefined;
  /** Only the end was read: these rows are the newest of the chain, and `added` of them come after `since.leaf`. */
  tail?: { added: number } | undefined;
};

const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const sizeOf = async (file: string): Promise<number | undefined> => { try { const s = await stat(file); return s.isFile() ? s.size : undefined; } catch { return undefined; } };

/** The `<id>.jsonl` the SDK would read, or undefined when it cannot be told for certain. Read-only. */
export async function findTranscript(configDir: string, sid: string, dir: string | undefined): Promise<string | undefined> {
  const projects = join(configDir, 'projects');
  if (dir !== undefined) {
    let real = dir;
    try { real = realpathSync(dir); } catch { /* a folder that is gone */ }
    const file = join(projects, real.normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`);
    if (await sizeOf(file)) return file;
  }
  const found: string[] = [];
  for (const name of await readdir(projects).catch(() => [] as string[])) {
    const file = join(projects, name, `${sid}.jsonl`);
    if (await sizeOf(file)) found.push(file);
  }
  return found.length === 1 ? found[0] : undefined;
}

/** A prompt the person (or the host) sent, as a raw transcript line. */
function isPromptLine(line: string): boolean {
  if (!line.includes('"user"') || line.includes('"tool_result"')) return false;
  try {
    const r = JSON.parse(line) as { type?: unknown; isSidechain?: unknown; isMeta?: unknown; isCompactSummary?: unknown; uuid?: unknown };
    return r.type === 'user' && typeof r.uuid === 'string' && r.isSidechain !== true && r.isMeta !== true && r.isCompactSummary !== true;
  } catch { return false; }
}

const isUserLine = (line: string): boolean => {
  if (!line.includes('"user"')) return false;
  try { const r = JSON.parse(line) as { type?: unknown; isSidechain?: unknown; uuid?: unknown }; return r.type === 'user' && typeof r.uuid === 'string' && r.isSidechain !== true; } catch { return false; }
};

/**
 * The newest part of the chain, read from the last prompt at or before `since.fileSize`. Undefined whenever it is not plainly a straight
 * continuation (a compaction, a branch, a rewind, too much added): the caller then reads the whole file.
 */
export async function readTail(file: string, sid: string, since: { fileSize: number; leaf: string | null }, size: number): Promise<Rows | undefined> {
  const { tailMaxBytes } = TRANSCRIPT_READ;
  if (since.leaf === null || since.fileSize <= 0 || size < since.fileSize || size - since.fileSize > tailMaxBytes) return undefined;
  const from = Math.max(0, since.fileSize - (tailMaxBytes - (size - since.fileSize)));
  const buf = Buffer.alloc(size - from);
  const handle = await open(file, 'r');
  try { if ((await handle.read(buf, 0, buf.length, from)).bytesRead !== buf.length) return undefined; } finally { await handle.close(); }
  let start = -1;
  let end = since.fileSize - from;
  const near = since.fileSize - from - TRANSCRIPT_READ.tailKeepBytes;
  while (end > 0) {
    const at = end < 2 ? 0 : buf.lastIndexOf(10, end - 2) + 1;
    if (at > 0 || from === 0) {
      const line = buf.toString('utf8', at, end);
      // Far enough back any user line will do: the rows before the leaf are only counted.
      if (isPromptLine(line) || (at <= near && isUserLine(line))) { start = at; break; }
    }
    end = at;
  }
  if (start < 0) return undefined;
  const text = buf.subarray(start);
  if (text.includes('"compact_boundary"') || text.includes('"isCompactSummary"')) return undefined;
  const tmp = mkdtempSync(join(tmpdir(), TRANSCRIPT_READ.tmpPrefix));
  try {
    const folder = join(tmp, 'projects', basename(dirname(file)));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(folder, `${sid}.jsonl`), text, { mode: 0o600 });
    const rows = await inConfigDir(tmp, () => getSessionMessages(sid)) as Rows;
    const leafAt = rows.findIndex((r) => r.uuid === since.leaf);
    if (leafAt < 0) return undefined;
    rows.tail = { added: rows.length - leafAt - 1 };
    return rows;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** The SDK reads the folder from the environment when the call starts: set for that moment only. */
function inConfigDir<T>(configDir: string, call: () => T): T {
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = configDir;
  try { return call(); } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; }
}

let queue: Promise<unknown> = Promise.resolve();
let generation = 0;
let running: { stop: () => void } | undefined;

/** The host is stopping: the read in progress and every one waiting end with an error. */
export function cancelTranscriptReads(): void {
  generation += 1;
  running?.stop();
}

export interface WorkerRead { file: string; configDir: string; dir: string | undefined; sid: string; from?: string | undefined; bare?: boolean | undefined; onSlow?: ((slow: boolean) => void) | undefined; onFallback?: ((why: string) => void) | undefined; compactionScanBytes?: number | undefined }

/** One worker read at a time, in the order asked. */
export function readInWorker(job: WorkerRead): Promise<Rows> {
  const asked = generation;
  let slow = false;
  const timer = job.onSlow ? setTimeout(() => { slow = true; job.onSlow!(true); }, TRANSCRIPT_READ.slowMs) : undefined;
  const run = queue.then(() => {
    if (asked !== generation) throw new Error('The conversation read was cancelled');
    return spawn(job);
  }).finally(() => { if (timer) clearTimeout(timer); if (slow) job.onSlow!(false); });
  queue = run.catch(() => undefined);
  return run;
}

function spawn(job: WorkerRead): Promise<Rows> {
  const tmp = mkdtempSync(join(tmpdir(), TRANSCRIPT_READ.tmpPrefix));
  const sdk = createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk');
  const { file, configDir, dir, sid, from, bare } = job;
  return new Promise<Rows>((resolve, reject) => {
    const worker = new Worker(TRANSCRIPT_WORKER, {
      eval: true,
      env: { ...process.env },
      resourceLimits: { maxYoungGenerationSizeMb: TRANSCRIPT_READ.workerYoungMb },
      workerData: { file, configDir, dir, sid, from, bare, tmp, sdk, limits: { ...TRANSCRIPT_READ.worker, ...(job.compactionScanBytes === undefined ? {} : { compactionScanBytes: job.compactionScanBytes }) } },
    });
    let rows = [] as unknown as Rows;
    let settled = false;
    const end = (err?: Error): void => {
      if (settled) return;
      settled = true;
      running = undefined;
      void worker.terminate().finally(() => {
        rmSync(tmp, { recursive: true, force: true });
        if (err) reject(err); else resolve(rows);
      });
    };
    running = { stop: () => end(new Error('The conversation read was cancelled')) };
    worker.on('message', (m: { rows?: SessionMessage[]; done?: boolean; begin?: number; fallback?: string; error?: string }) => {
      if (m.error !== undefined) return end(new Error(m.error));
      if (m.fallback !== undefined) { rows = [] as unknown as Rows; job.onFallback?.(m.fallback); return; }
      for (const r of m.rows ?? []) rows.push(r);
      if (m.done) { rows.wholeFrom = m.begin ?? 0; end(); }
    });
    worker.on('error', (err) => end(err instanceof Error ? err : new Error(String(err))));
    worker.on('exit', (code) => end(new Error(`The conversation reader stopped (${code})`)));
  });
}

/** `getSessionMessages` that never holds the host's thread for a large conversation. Same rows, ids and order. */
export async function boundedSessionMessages(sid: string, options?: ReadOptions): Promise<Rows> {
  // Read before the first await: the caller points this at the chat's account folder only for the moment of the call.
  const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const { from, bare, since, onSlow, ...sdkOptions } = options ?? {};
  const plain = (): Promise<Rows> => inConfigDir(configDir, () => getSessionMessages(sid, options === undefined ? undefined : sdkOptions)) as Promise<Rows>;
  // Paging and the other SDK options are applied by the SDK to what it read: left to it.
  if (!PLAIN_ID.test(sid) || Object.keys(sdkOptions).some((k) => k !== 'dir')) return plain();
  const file = await findTranscript(configDir, sid, sdkOptions.dir);
  const size = file ? await sizeOf(file) : undefined;
  if (!file || size === undefined || size <= TRANSCRIPT_READ.inlineMaxBytes) return plain();
  if (since) {
    const tail = await readTail(file, sid, since, size).catch(() => undefined);
    if (tail) return tail;
  }
  return readInWorker({ file, configDir, dir: sdkOptions.dir, sid, from, bare, onSlow });
}
