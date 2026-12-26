import { MASTER_CHAT } from '@idx/protocol/config-master';
import { execFile } from 'node:child_process';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { classify, lastStatusLine, parseLsofCwd, parseScan, pickChatPrograms, programCounts, programRuns, programState, type ScanRow } from '@idx/protocol/chat-agents';
import { plainCommand } from '@idx/protocol/jobs';
import { serviceName } from '@idx/protocol/service-name';
import { CHAT_AGENTS } from '@idx/protocol/config-chat-agents';
import { CLI_MARK } from '@idx/protocol/config';
import { redact } from '@idx/protocol/observability';
import type { ChatAgentProc } from '@idx/protocol/schemas';

export interface ChatAgentsDeps {
  now(): number;
  log(msg: string): void;
  /** A chat of this data folder (a program carrying any other id is never listed). */
  knownChat(id: string): boolean;
  /** Pids IDX runs or already shows (the host, every tracked chat CLI / terminal, watched detached jobs). They and their descendants are skipped. */
  exclude(): ReadonlySet<number>;
  /** The list changed. */
  changed(items: ChatAgentProc[]): void;
  home?: string | undefined;
  /** Seams for tests. */
  ps?: (() => Promise<{ plain: string; withEnv: string } | null>) | undefined;
  cwds?: ((pids: readonly number[]) => Promise<Map<number, string>>) | undefined;
  readStatus?: ((path: string, maxBytes?: number) => { text: string; mtimeMs: number; size?: number } | null) | undefined;
  kill?: ((pid: number) => void) | undefined;
  setInterval?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((t: unknown) => void) | undefined;
  platform?: NodeJS.Platform | undefined;
}

/** `partialOk`: lsof exits 1 when one of the pids is gone and its output is still good. A ps that failed, timed out or overflowed is never used (a partial list would mark live programs Ended). */
const run = (file: string, args: string[], timeout: number, maxBuffer: number, partialOk = false): Promise<string | null> => new Promise((done) => {
  execFile(file, args, { timeout, maxBuffer }, (err, stdout) => done(err && !(partialOk && stdout && (err as { code?: unknown }).code === 1) ? null : String(stdout)));
});

/** The person's own processes only (`-U <uid>`); `-ww` so long arguments are whole. */
async function realPs(): Promise<{ plain: string; withEnv: string } | null> {
  const uid = String(process.getuid?.() ?? '');
  if (!uid) return null;
  const [plain, withEnv] = await Promise.all([
    run('/bin/ps', ['-ww', '-U', uid, '-o', 'pid=,ppid=,etime=,pcpu=,command='], CHAT_AGENTS.psTimeoutMs, CHAT_AGENTS.psMaxBytes),
    run('/bin/ps', ['-E', '-ww', '-U', uid, '-o', 'pid=,command='], CHAT_AGENTS.psTimeoutMs, CHAT_AGENTS.psMaxBytes),
  ]);
  return plain && withEnv ? { plain, withEnv } : null;
}

async function realCwds(pids: readonly number[]): Promise<Map<number, string>> {
  if (pids.length === 0) return new Map();
  const out = await run('/usr/sbin/lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fn'], CHAT_AGENTS.lsofTimeoutMs, 1_000_000, true);
  return out ? parseLsofCwd(out) : new Map();
}

/** The tail of a status file and when it was written. Only a regular file; at most `maxBytes` (default `statusTailBytes`). */
function realReadStatus(path: string, maxBytes: number = CHAT_AGENTS.statusTailBytes): { text: string; mtimeMs: number; size: number } | null {
  let fd: number | undefined;
  try {
    // A FIFO or device named STATUS.log must never block the host: only a regular file is opened, and never waiting.
    // A symlink named STATUS.log is never followed (lstat here, O_NOFOLLOW below).
    if (!lstatSync(path).isFile()) return null;
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const len = Math.min(maxBytes, st.size);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, st.size - len);
    return { text: buf.toString('utf8'), mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

interface Entry { item: ChatAgentProc; cwd: string | null }

/**
 * IDX-1399: agents and jobs a chat started on its own (detached `claude -p …`, a `nohup node …`), found by the chat id every program the
 * chat's CLI starts inherits. One capped scan per `CHAT_AGENTS.pollMs` of the person's own processes; nothing is started, nothing is
 * written. The environment is read only for the chat id (parseScan drops the rest at once); arguments are shown redacted and cut. A
 * program's status line is the last line of `STATUS.log` in its working folder. Stop is one SIGTERM to one pid, only after a fresh scan
 * shows the same program (same pid, same start time, same chat id). macOS only (`ps -E`); elsewhere the list stays empty.
 */
export class ChatAgentsService {
  private readonly entries = new Map<string, Entry>();
  private timer: unknown = null;
  private scanning: Promise<void> | null = null;
  private lastSent = '';
  private scanned = false;

  constructor(private readonly d: ChatAgentsDeps) {}

  private get home(): string { return this.d.home ?? homedir(); }
  private get supported(): boolean { return (this.d.platform ?? process.platform) === 'darwin'; }

  start(): void {
    if (!this.supported || this.timer !== null) return;
    this.timer = (this.d.setInterval ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); t.unref?.(); return t; }))(() => { void this.scan(); }, CHAT_AGENTS.pollMs);
  }

  dispose(): void {
    if (this.timer !== null) (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = null;
  }

  /** IDX-1604: the last scan's list, synchronously (nothing is scanned here). */
  current(): ChatAgentProc[] { return this.items(); }

  /** The current list (scans once first when nothing was read yet). */
  async list(): Promise<ChatAgentProc[]> {
    if (!this.scanned) await this.scan();
    return this.items();
  }

  /**
   * Programs running now per chat, the way every surface counts them (`programCounts` + `programRuns`: the Agents panel, the sidebar badge).
   * Synchronous, from the last scan; nothing is scanned here.
   */
  runningBySession(): Map<string, { agents: number; jobs: number; stale: number }> {
    const out = new Map<string, { agents: number; jobs: number; stale: number }>();
    const now = this.d.now();
    for (const { item: p } of this.entries.values()) {
      if (!programCounts(p)) continue;
      const st = programState({ alive: p.alive, statusLine: p.statusLine ?? null, statusAt: p.statusAt ?? null }, now);
      if (!programRuns(st.state)) continue;
      const c = out.get(p.sessionId) ?? { agents: 0, jobs: 0, stale: 0 };
      // IDX-1587: a program quiet for longer than the stale limit is a leftover (listed apart, never working).
      if (st.quietMs > MASTER_CHAT.staleAfterMs) c.stale += 1;
      else if (p.kind === 'agent') c.agents += 1; else c.jobs += 1;
      out.set(p.sessionId, c);
    }
    return out;
  }

  private items(): ChatAgentProc[] {
    return [...this.entries.values()].map((e) => e.item).sort((a, b) => a.startedAt - b.startedAt || a.pid - b.pid);
  }

  /** One scan (overlapping calls share it). */
  scan(): Promise<void> {
    if (!this.supported) return Promise.resolve();
    this.scanning ??= this.scanOnce().catch((err) => { this.d.log(`chat agents scan: ${String(err)}`); }).finally(() => { this.scanning = null; });
    return this.scanning;
  }

  private async rows(): Promise<ScanRow[] | null> {
    const ps = await (this.d.ps ?? realPs)();
    return ps ? parseScan(ps.plain, ps.withEnv) : null;
  }

  private pick(rows: readonly ScanRow[]): ScanRow[] {
    const exclude = new Set(this.d.exclude());
    exclude.add(process.pid);
    return pickChatPrograms(rows, { knownChat: (id) => this.d.knownChat(id), exclude });
  }

  private async scanOnce(): Promise<void> {
    const rows = await this.rows();
    // A list that could not be read keeps the last answer (never an empty list by mistake).
    if (rows === null) return;
    this.scanned = true;
    const now = this.d.now();
    let picked = this.pick(rows);
    if (picked.length > CHAT_AGENTS.maxPrograms) {
      this.d.log(`chat agents: ${picked.length} programs found, showing the oldest ${CHAT_AGENTS.maxPrograms}`);
      picked = picked.slice(0, CHAT_AGENTS.maxPrograms);
    }
    const cwds = await (this.d.cwds ?? realCwds)(picked.map((r) => r.pid)).catch(() => new Map<number, string>());
    const seen = new Set<string>();
    for (const r of picked) {
      const startedAt = now - r.elapsedMs;
      const prev = [...this.entries.entries()].find(([, e]) => e.item.pid === r.pid && e.item.alive && Math.abs(e.item.startedAt - startedAt) <= CHAT_AGENTS.startToleranceMs);
      const key = prev?.[0] ?? `${r.pid}:${Math.round(startedAt / 1000)}`;
      seen.add(key);
      const cwd = cwds.get(r.pid) ?? prev?.[1].cwd ?? null;
      const info = classify(r.args, this.home);
      const service = info.kind === 'job' ? serviceName(r.args, cwd, this.home) : null;
      const item: ChatAgentProc = {
        sessionId: r.chatId!, pid: r.pid, startedAt: prev?.[1].item.startedAt ?? startedAt, alive: true,
        kind: info.kind, program: info.program, name: info.prompt ?? (info.cli ? (cwd && usableName(folderName(cwd), this.home) ? CHAT_AGENTS.copy.inFolder((CLI_MARK.names as Record<string, string>)[info.cli] ?? info.cli, folderName(cwd)) : (CLI_MARK.names as Record<string, string>)[info.cli] ?? info.cli) : service?.name ?? jobName(r.args, info.program, cwd, this.home)),
        ...(service ? { role: service.role } : {}),
        ...(info.cli ? { cli: info.cli } : {}), ...(info.model ? { model: info.model } : {}), ...(info.prompt ? { prompt: info.prompt } : {}),
        ...(cwd ? { folder: redact(cwd, { home: this.home }) } : {}),
        ...this.status(cwd),
      };
      this.entries.set(key, { item, cwd });
    }
    for (const [key, e] of this.entries) {
      if (seen.has(key)) continue;
      if (e.item.alive) {
        // Gone since the last scan: read its status once more (a worker writes DONE just before it exits).
        this.entries.set(key, { ...e, item: { ...e.item, alive: false, endedAt: now, ...this.status(e.cwd) } });
      } else if (e.item.endedAt !== undefined && now - e.item.endedAt > CHAT_AGENTS.keepEndedMs) this.entries.delete(key);
    }
    this.send();
  }

  private status(cwd: string | null): Pick<ChatAgentProc, 'statusLine' | 'statusAt' | 'statusPath'> {
    if (!cwd) return {};
    const path = join(cwd, CHAT_AGENTS.statusFile);
    const s = (this.d.readStatus ?? realReadStatus)(path);
    if (!s) return {};
    const line = lastStatusLine(s.text);
    return { statusPath: path, statusAt: Math.round(s.mtimeMs), ...(line ? { statusLine: redact(line, { home: this.home, maxChars: CHAT_AGENTS.statusLineChars }) } : {}) };
  }

  private send(): void {
    const items = this.items();
    const body = JSON.stringify(items);
    if (body === this.lastSent) return;
    this.lastSent = body;
    this.d.changed(items);
  }

  /**
   * IDX-1421: Open log. The STATUS.log of one listed program, read in IDX (the Logs view) instead of handing a `.log` to the Mac's own app
   * (Console). Only the path this service found for that pid and chat is read, never a path from the window; the newest
   * `logTailBytes`, a regular file only, each line redacted like the status line. A cut first line (the tail started mid-line) is dropped.
   */
  readLog(sessionId: string, pid: number): { found: boolean; text: string; bytes: number; cut: boolean } {
    const none = { found: false, text: '', bytes: 0, cut: false };
    const e = [...this.entries.values()].find((x) => x.item.sessionId === sessionId && x.item.pid === pid);
    const path = e?.item.statusPath;
    if (!path) return none;
    const s = (this.d.readStatus ?? realReadStatus)(path, CHAT_AGENTS.logTailBytes);
    if (!s) return none;
    const bytes = s.size ?? Buffer.byteLength(s.text);
    const cut = bytes > CHAT_AGENTS.logTailBytes;
    // Redacted as one text (a key printed over several lines is matched BEGIN to END), then the cut first line is dropped.
    const lines = redact(s.text, { home: this.home }).split('\n');
    if (cut) lines.shift();
    return { found: true, text: lines.join('\n'), bytes, cut };
  }

  /**
   * Stop one listed program (the person confirmed in the window). A fresh scan must still show that pid with the same start time and the
   * same chat id, outside IDX's own processes; then one SIGTERM goes to that pid only (never its group, never by name). False otherwise.
   */
  async stop(sessionId: string, pid: number): Promise<boolean> {
    const e = [...this.entries.values()].find((x) => x.item.sessionId === sessionId && x.item.pid === pid && x.item.alive);
    if (!e) return false;
    const rows = await this.rows();
    if (rows === null) return false;
    const now = this.d.now();
    const row = this.pick(rows).find((r) => r.pid === pid);
    if (!row || row.chatId !== sessionId || Math.abs(now - row.elapsedMs - e.item.startedAt) > CHAT_AGENTS.startToleranceMs) return false;
    try { (this.d.kill ?? ((p: number) => { process.kill(p, 'SIGTERM'); }))(pid); } catch (err) { this.d.log(`stop chat program ${pid}: ${String(err)}`); return false; }
    void this.scan();
    return true;
  }
}

const folderName = (p: string): string => p.replace(/\/+$/, '').split('/').pop() || p;

/** A name worth showing: not empty, not a bare slash or tilde, not the home folder's own name (a path piece is not a name). */
function usableName(n: string, home: string | undefined): boolean {
  const t = n.trim();
  if (!/[A-Za-z0-9]/.test(t)) return false;
  return !(home && t === folderName(home));
}

/** A job's plain name: what its command is (a script and its key arguments), else its program, else its folder, never a path piece. */
function jobName(args: string, program: string, cwd: string | null, home: string | undefined): string {
  const command = redact(plainCommand(args), { home, maxChars: CHAT_AGENTS.commandChars }).replace(/…\[\+\d+ chars\]$/, '…');
  for (const c of [command, program, cwd ? folderName(cwd) : '']) if (usableName(c, home)) return c.trim();
  return CHAT_AGENTS.copy.jobFallback;
}
