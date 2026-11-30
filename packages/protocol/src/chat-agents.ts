import { CHAT_AGENTS } from './config-chat-agents.js';
import { redact } from './observability.js';

/**
 * IDX-1399 (pure): which processes a chat started outside its own CLI, from two listings of the person's own processes:
 *   plain    `ps -ww -U <uid> -o pid=,ppid=,etime=,pcpu=,command=`
 *   withEnv  `ps -E -ww -U <uid> -o pid=,command=`  (macOS appends the environment after the arguments)
 * The environment is the part of the second line after the first line's arguments; only the chat id is taken from it, the rest is dropped
 * at once and never stored, logged or returned.
 */

export interface ScanRow { pid: number; ppid: number; elapsedMs: number; cpu: number; args: string; chatId: string | null }

const UNIT = { day: 86_400_000, hour: 3_600_000, minute: 60_000, second: 1_000 };

/** `[[dd-]hh:]mm:ss` (ps etime) in ms. */
export function etimeToMs(s: string): number {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(s.trim());
  if (!m) return NaN;
  return Number(m[1] ?? 0) * UNIT.day + Number(m[2] ?? 0) * UNIT.hour + Number(m[3]) * UNIT.minute + Number(m[4]) * UNIT.second;
}

/** The chat id in an environment suffix (`… IDX_CHAT_ID=<id> …`), or null. The value must look like an id. */
export function chatIdIn(env: string): string | null {
  const re = new RegExp(`(?:^|\\s)${CHAT_AGENTS.envName}=(\\S+)`);
  const id = re.exec(env)?.[1];
  return id !== undefined && CHAT_AGENTS.idPattern.test(id) ? id : null;
}

export function parseScan(plain: string, withEnv: string): ScanRow[] {
  const rows = new Map<number, ScanRow>();
  for (const line of plain.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const elapsedMs = etimeToMs(m[3]!);
    if (!Number.isFinite(elapsedMs)) continue;
    rows.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), elapsedMs, cpu: Number(m[4]), args: m[5]!, chatId: null });
  }
  for (const line of withEnv.split('\n')) {
    const m = /^\s*(\d+)\s(.*)$/.exec(line);
    if (!m) continue;
    const row = rows.get(Number(m[1]));
    if (!row) continue;
    const rest = m[2]!.replace(/^\s+/, '');
    // A line whose arguments changed between the two listings is skipped (never guessed).
    if (!rest.startsWith(row.args)) continue;
    row.chatId = chatIdIn(rest.slice(row.args.length));
  }
  return [...rows.values()];
}

export interface PickOptions {
  /** Chats of this data folder. A program carrying any other id is never listed. */
  knownChat: (id: string) => boolean;
  /** Processes IDX itself runs or already shows: the host, each chat's CLI and terminal, watched detached jobs. They and their descendants are skipped. */
  exclude: ReadonlySet<number>;
}

/** Walks up the parent chain (capped). */
function ancestors(pid: number, byPid: ReadonlyMap<number, ScanRow>): number[] {
  const out: number[] = [];
  let cur = byPid.get(pid)?.ppid;
  for (let i = 0; cur !== undefined && cur > 1 && i < CHAT_AGENTS.maxDepth; i++) {
    out.push(cur);
    cur = byPid.get(cur)?.ppid;
  }
  return out;
}

/** The top-level programs a chat started on its own: a known chat id, not IDX's own (or under it), and no listed ancestor. */
export function pickChatPrograms(rows: readonly ScanRow[], o: PickOptions): ScanRow[] {
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const candidates = rows.filter((r) => {
    if (r.chatId === null || r.pid <= 1 || !o.knownChat(r.chatId) || o.exclude.has(r.pid)) return false;
    return !ancestors(r.pid, byPid).some((a) => o.exclude.has(a));
  });
  const ids = new Set(candidates.map((r) => r.pid));
  return candidates.filter((r) => !ancestors(r.pid, byPid).some((a) => ids.has(a))).sort((a, b) => b.elapsedMs - a.elapsedMs || a.pid - b.pid);
}

const base = (p: string): string => p.replace(/\/+$/, '').split('/').pop() ?? p;
const stripExt = (n: string): string => n.replace(/\.(?:m?js|cjs|ts|py|rb|sh)$/, '');

export interface ProgramInfo {
  kind: 'agent' | 'job';
  /** The CLI mark id for an agent (`claude`, `codex`, …). */
  cli?: string;
  model?: string;
  /** The prompt's first words (redacted, cut). */
  prompt?: string;
  /** The program and its first argument (redacted, cut): what a job is. */
  program: string;
}

function valueAfter(tokens: readonly string[], flags: readonly string[]): { at: number; value: string } | null {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    for (const f of flags) {
      if (t === f && i + 1 < tokens.length) return { at: i + 1, value: tokens[i + 1]! };
      if (f.startsWith('--') && t.startsWith(`${f}=`)) return { at: i, value: t.slice(f.length + 1) };
    }
  }
  return null;
}

/** What a program is, from its arguments only (a space-joined argv: a prompt's own spaces cannot be told from separators, so this is approximate). */
export function classify(args: string, home?: string): ProgramInfo {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  const clean = (s: string, max: number): string => redact(s, { home, maxChars: max }).replace(/…\[\+\d+ chars\]$/, '…');
  let at = 0;
  if (tokens.length > 1 && CHAT_AGENTS.interpreters.includes(base(tokens[0]!))) {
    const script = tokens.findIndex((t, i) => i > 0 && !t.startsWith('-'));
    if (script > 0) at = script;
  }
  const head = tokens[at] ?? '';
  let cli = CHAT_AGENTS.agentPrograms[stripExt(base(head))];
  if (!cli) for (const [piece, id] of Object.entries(CHAT_AGENTS.agentPaths)) if (head.includes(piece)) { cli = id; break; }
  const programWords = [base(tokens[0] ?? ''), ...(at > 0 ? [base(head)] : tokens.slice(1, 2).map((t) => (t.includes('/') ? base(t) : t)))];
  const program = clean(programWords.filter(Boolean).join(' '), CHAT_AGENTS.commandChars);
  if (!cli) return { kind: 'job', program: clean(tokens.map((t, i) => (i === 0 ? base(t) : t)).join(' '), CHAT_AGENTS.commandChars) };
  const rest = tokens.slice(at + 1);
  const model = valueAfter(rest, CHAT_AGENTS.modelFlags)?.value;
  let prompt: string | undefined;
  const p = valueAfter(rest, CHAT_AGENTS.promptFlags);
  if (p && !p.value.startsWith('-')) {
    // `-p <words…>` up to the next flag (`--prompt=<words…>` too).
    const words = [p.value];
    for (let i = p.at + 1; i < rest.length && !rest[i]!.startsWith('-'); i++) words.push(rest[i]!);
    const text = words.join(' ').replace(/^["']|["']$/g, '').trim();
    if (text) prompt = clean(text, CHAT_AGENTS.promptChars);
  } else if (cli === 'codex' && rest[0] === 'exec') {
    const words: string[] = [];
    for (let i = 1; i < rest.length && !rest[i]!.startsWith('-'); i++) words.push(rest[i]!);
    if (words.length) prompt = clean(words.join(' '), CHAT_AGENTS.promptChars);
  }
  return { kind: 'agent', cli, program: clean(base(head) === head ? head : base(head), CHAT_AGENTS.commandChars), ...(model ? { model: clean(model, 60) } : {}), ...(prompt ? { prompt } : {}) };
}

/** The last non-empty line of a status file's tail (cut), or null. */
export function lastStatusLine(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  const last = lines[lines.length - 1];
  if (last === undefined) return null;
  return last.length > CHAT_AGENTS.statusLineChars ? `${last.slice(0, CHAT_AGENTS.statusLineChars - 1)}…` : last;
}

export type ChatProgramState = 'working' | 'quiet' | 'finished' | 'ended';

/** One state for a listed program: DONE as its last status line = finished; gone = ended; a status file not written for a while = quiet. */
export function programState(p: { alive: boolean; statusLine?: string | null | undefined; statusAt?: number | null | undefined }, now: number): { state: ChatProgramState; quietMs: number } {
  if (p.statusLine !== undefined && p.statusLine !== null && p.statusLine.trim().toUpperCase() === CHAT_AGENTS.doneWord) return { state: 'finished', quietMs: 0 };
  if (!p.alive) return { state: 'ended', quietMs: 0 };
  const quietMs = p.statusAt ? Math.max(0, now - p.statusAt) : 0;
  return quietMs >= CHAT_AGENTS.quietAfterMs ? { state: 'quiet', quietMs } : { state: 'working', quietMs };
}

/** Whether the program is still running (working or quiet). */
export const programRuns = (s: ChatProgramState): boolean => s === 'working' || s === 'quiet';

/**
 * Whether a running program counts as work the chat is doing ("N agents working", the strip, the sidebar's Working): an agent CLI, or a job
 * that writes a STATUS.log. A bare job with no status file (a dev server, a daemon that inherited the id) is listed but never keeps the chat
 * Working forever.
 */
export const programCounts = (p: { kind: 'agent' | 'job'; statusPath?: string | undefined }): boolean => p.kind === 'agent' || p.statusPath !== undefined;

/** The `lsof -a -p <pids> -d cwd -Fn` answer as pid -> folder. */
export function parseLsofCwd(out: string): Map<number, string> {
  const map = new Map<number, string>();
  let pid: number | null = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid !== null && Number.isInteger(pid)) map.set(pid, line.slice(1));
  }
  return map;
}
