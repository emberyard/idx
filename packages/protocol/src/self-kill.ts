import { APPROVALS } from './config.js';
import { splitSteps, wordsOf } from './command-steps.js';
import { substitutions } from './bypass-policy.js';
import { SELF_KILL, type OwnKind } from './config-self-kill.js';

/**
 * IDX-1719: would this shell command stop one of IDX's own processes? Pure. The command is read the way `bypassVerdict` reads it (steps,
 * `bash -c`, `eval`, `xargs`, `sudo`/`env`/`nohup` prefixes, `$( )` and back-ticks); every pattern pkill would use is checked, stray ones
 * after the first included (BSD `pkill -f server.py -0` takes `-0` as a second pattern). The host passes the live process list at decision
 * time (`ProcRow[]`); `null` = the list could not be read, which holds. A kill-by-name that cannot match an IDX process is not held here.
 * Not covered: pids found by other means (`lsof -ti :port`, `awk` over `ps`) and a pattern the shell builds at run time.
 */

export interface ProcRow { pid: number; ppid: number; /** The process name (macOS p_comm, at most 16 characters). */ name: string; /** The full command line. */ command: string }
/** What the host knows about itself: its own pid and its parent (the Electron app). */
export interface SelfRoots { pid: number; ppid: number }

export interface NameRequest {
  tool: 'pkill' | 'killall' | 'pgrep' | 'pidof' | 'grep';
  patterns: string[];
  /** pkill / pgrep -f: match the whole command line, not just the name. */
  full: boolean;
  exact: boolean;
  ignoreCase: boolean;
  invert: boolean;
  /** A grep chain keeps only lines that match ALL its patterns; pkill's patterns are any-of. */
  all: boolean;
  /** The pattern is literal text (grep -F), not a regex. */
  literal: boolean;
}
export interface KillScan {
  requests: NameRequest[];
  /** IDX-1726: literal numeric pids a plain `kill [-SIG] <pid>` names (also `xargs kill <pid>`). */
  pids: number[];
  /** A pattern or a pid source IDX cannot evaluate. */
  unevaluable: boolean;
}
/**
 * IDX-1726: in Run without asking (Bypass, Autonomous) only a DEFINITE match holds: some process the command would signal is one of IDX's own.
 * Not being able to evaluate the command (a `$VAR` pattern, awk over `ps`, an unreadable process list) runs. The asking modes keep the
 * IDX-1719 behaviour (unsure = hold).
 */
export interface SelfKillOptions { definiteOnly?: boolean | undefined }
export interface SelfKillHit { kind: OwnKind | 'unreadable'; pattern?: string | undefined; pid?: number | undefined; reason: string }

const base = (w: string): string => w.split('/').pop() ?? w;
const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;
const PREFIX = ['env', 'time', 'nohup', 'command', 'exec', 'nice', 'caffeinate', 'timeout', 'gtimeout', 'sudo', 'doas', 'builtin'];
const SIGNALS = new Set(SELF_KILL.signals);
const DYNAMIC = /\$[A-Za-z_{(]|`/;
const PK_VALUE = new Set('GgJPTUutFcMNdsOr'.split(''));
const PK_BROAD = new Set('GgJTUut'.split(''));
const PK_LONG_VALUE = new Set(['--signal', '--pidfile', '--parent', '--pgroup', '--session', '--terminal', '--euid', '--uid', '--group', '--runstates', '--ns', '--nslist', '--cgroup']);

function stripPrefixes(words: string[]): string[] {
  const w = words.filter((x) => x !== '{' && x !== '}' && x !== '(' && x !== ')');
  // A group's own parentheses (`(pkill x) &`), not a `$( … )`.
  if (w.length > 0 && w[0]!.startsWith('(') && !w[0]!.startsWith('$(')) w[0] = w[0]!.replace(/^\(+/, '');
  if (w.length > 0 && !/\$\(|`/.test(w.join(' ')) && w.at(-1)!.endsWith(')')) w[w.length - 1] = w.at(-1)!.replace(/\)+$/, '');
  for (;;) {
    while (w.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!)) w.shift();
    while (w.length > 0 && /^(do|then|else|elif|if|while|until|!|\{|\()$/.test(w[0]!) && w.length > 1) w.shift();
    if (w.length > 0 && PREFIX.includes(base(w[0]!))) {
      const was = base(w.shift()!);
      while (w.length > 0 && (isFlag(w[0]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!))) w.shift();
      if ((was === 'timeout' || was === 'gtimeout') && w.length > 0 && /^\d/.test(w[0]!)) w.shift();
      continue;
    }
    return w;
  }
}

const isSignalWord = (w: string): boolean => /^-\d+$/.test(w) || (/^-[A-Z][A-Z0-9]+$/.test(w) && SIGNALS.has(w.slice(1).replace(/^SIG/, '')));
const isZeroSignal = (args: readonly string[]): boolean => {
  if (args[0] === '-0') return true;
  const s = args.indexOf('-s');
  if (s >= 0 && args[s + 1] === '0') return true;
  return args[0] === '--signal' && args[1] === '0';
};

/** pkill / pgrep: the signal comes first, then flags, then patterns. BSD getopt stops at the first pattern, so a flag-looking word after it is a pattern too. */
function parsePk(tool: 'pkill' | 'pgrep', args: readonly string[], scan: KillScan): NameRequest | null {
  const req: NameRequest = { tool, patterns: [], full: false, exact: false, ignoreCase: false, invert: false, all: false, literal: false };
  let seenPattern = false;
  let broad = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (w === '--') { for (const p of args.slice(i + 1)) req.patterns.push(p); break; }
    if (seenPattern) {
      // After the first pattern: a flag-looking word is a pattern (BSD); GNU would read -f / -i as flags, so those are applied too.
      req.patterns.push(w);
      if (/^-[A-Za-z]+$/.test(w) && !isSignalWord(w)) { if (w.includes('f')) req.full = true; if (w.includes('i')) req.ignoreCase = true; }
      continue;
    }
    if (w.startsWith('--')) {
      const name = w.replace(/=.*/, '');
      if (name === '--full') req.full = true;
      else if (name === '--exact') req.exact = true;
      else if (name === '--ignore-case') req.ignoreCase = true;
      else if (name === '--inverse' || name === '--invert') req.invert = true;
      else if (PK_LONG_VALUE.has(name)) { if (!w.includes('=')) i++; if (name !== '--signal' && name !== '--parent' && name !== '--pidfile') broad = true; }
      continue;
    }
    if (isSignalWord(w)) continue;
    if (/^-[A-Za-z0-9]+$/.test(w)) {
      const letters = w.slice(1);
      for (let k = 0; k < letters.length; k++) {
        const c = letters[k]!;
        if (c === 'f') req.full = true;
        else if (c === 'x') req.exact = true;
        else if (c === 'i') req.ignoreCase = true;
        else if (c === 'v') req.invert = true;
        else if (PK_VALUE.has(c)) { if (PK_BROAD.has(c)) broad = true; if (k === letters.length - 1) i++; break; }
      }
      continue;
    }
    if (isFlag(w)) { req.patterns.push(w); seenPattern = true; continue; } // `-` followed by something odd: a pattern
    req.patterns.push(w);
    seenPattern = true;
  }
  if (req.patterns.length === 0) {
    // `pkill -u me` kills everything of that user; `pkill -P 123` only that pid's children (not by name).
    if (broad) scan.unevaluable = true;
    return null;
  }
  if (req.patterns.some((p) => DYNAMIC.test(p))) scan.unevaluable = true;
  req.patterns = req.patterns.filter((p) => !DYNAMIC.test(p));
  return req.patterns.length > 0 ? req : null;
}

/** killall (macOS and Linux): names, not regexes (macOS -m takes a regex). `-s` only prints, `-l` lists, signal 0 sends nothing. */
function parseKillall(args: readonly string[], scan: KillScan): NameRequest | null {
  if (args.some((a) => a === '-s' || a === '-l' || a === '--list' || a === '--help') || isZeroSignal(args)) return null;
  const req: NameRequest = { tool: 'killall', patterns: [], full: false, exact: true, ignoreCase: false, invert: false, all: false, literal: true };
  let broad = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (w === '--') { req.patterns.push(...args.slice(i + 1)); break; }
    if (isSignalWord(w)) continue;
    if (w === '-m' || w === '--regexp') { req.literal = false; continue; }
    if (w === '-I' || w === '--ignore-case') { req.ignoreCase = true; continue; }
    if (w === '-u' || w === '-t' || w === '--user' || w === '--tty' || w === '-c' || w === '-g' || w === '--pgid') { broad = broad || w !== '-c'; i++; continue; }
    if (/^-[A-Za-z]+$/.test(w)) { if (w.includes('m')) req.literal = false; if (w.includes('I')) req.ignoreCase = true; continue; }
    req.patterns.push(w);
  }
  if (req.patterns.length === 0) { if (broad) scan.unevaluable = true; return null; }
  if (req.patterns.some((p) => DYNAMIC.test(p))) scan.unevaluable = true;
  req.patterns = req.patterns.filter((p) => !DYNAMIC.test(p));
  return req.patterns.length > 0 ? req : null;
}

/** `grep` after `ps` in a pipeline keeps the lines that match: its pattern is matched against the process command lines. */
function parseGrep(cmd: string, args: readonly string[]): { pattern: string; ignoreCase: boolean; literal: boolean } | null {
  let ignoreCase = false;
  let literal = cmd === 'fgrep';
  let pattern: string | null = null;
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (w === '-e' || w === '--regexp') { pattern = args[++i] ?? null; continue; }
    if (/^--regexp=/.test(w)) { pattern = w.slice(9); continue; }
    if (isFlag(w)) {
      if (/^-[A-Za-z]*v[A-Za-z]*$/.test(w) || w === '--invert-match') return null; // removes lines: never narrows towards IDX
      if (/^-[A-Za-z]*i[A-Za-z]*$/.test(w) || w === '--ignore-case') ignoreCase = true;
      if (/^-[A-Za-z]*F[A-Za-z]*$/.test(w)) literal = true;
      continue;
    }
    if (pattern === null) pattern = w;
  }
  return pattern === null ? null : { pattern, ignoreCase, literal };
}

function pushRequest(scan: KillScan, r: NameRequest | null): void { if (r) scan.requests.push(r); }

/** The literal numeric pids in `kill`'s arguments (after the signal and its flags). `$p`, `%1` and the like are not evaluated here. */
function killPids(args: readonly string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (w === '-s' || w === '-n') { i++; continue; }
    if (/^\d+$/.test(w)) out.push(Number(w));
  }
  return out;
}

/** One step's words: what it asks to kill by name (always), and whether it is a pid sink (`kill`, `xargs kill`). Returns the step's own program. */
function stepRequests(words: string[], scan: KillScan, depth: number, sink: { v: boolean }): void {
  const w = stripPrefixes(words);
  if (w.length === 0) return;
  const cmd = base(w[0]!);
  const rest = w.slice(1);
  if (cmd === 'pkill') { if (!isZeroSignal(rest)) pushRequest(scan, parsePk('pkill', rest, scan)); return; }
  if (cmd === 'killall') { pushRequest(scan, parseKillall(rest, scan)); return; }
  if (cmd === 'kill') { if (!isZeroSignal(rest)) { sink.v = true; scan.pids.push(...killPids(rest)); } return; }
  if (/^(bash|sh|zsh|dash|ksh)$/.test(cmd)) {
    const ci = rest.findIndex((x) => /^-[a-z]*c[a-z]*$/.test(x));
    if (ci >= 0 && rest[ci + 1] !== undefined) scanLine(rest[ci + 1]!, scan, depth + 1, false);
    return;
  }
  if (cmd === 'eval') { scanLine(rest.join(' '), scan, depth + 1, false); return; }
  if (cmd === 'xargs') {
    let i = 0;
    while (i < rest.length && isFlag(rest[i]!)) i += ['-n', '-I', '-P', '-L', '-s', '-d', '-E', '-J'].includes(rest[i]!) ? 2 : 1;
    const inner = rest.slice(i);
    if (inner.length > 0) {
      // `xargs pkill -f x` has its own pattern; `xargs kill` takes pids from the pipe.
      const ic = base(stripPrefixes(inner)[0] ?? '');
      if (ic === 'kill') { const ia = stripPrefixes(inner).slice(1); if (!isZeroSignal(ia)) { sink.v = true; scan.pids.push(...killPids(ia)); } } else stepRequests(inner, scan, depth + 1, sink);
    }
  }
}

function scanLine(command: string, scan: KillScan, depth: number, inheritedSink: boolean): void {
  if (depth > 5) { if (/kill/.test(command)) scan.unevaluable = true; return; }
  const steps = splitSteps(command, true);
  const pipelines: string[][] = [];
  for (const s of steps) {
    if (s.op === '|' && pipelines.length > 0) pipelines[pipelines.length - 1]!.push(s.text);
    else pipelines.push([s.text]);
  }
  const sink = { v: inheritedSink };
  const parsed = pipelines.map((p) => p.map((t) => stripPrefixes(wordsOf(t).words)));
  for (const pl of parsed) for (const words of pl) stepRequests(words, scan, depth, sink);
  // A `$( … )` or back-tick is a command line of its own; it feeds pids to a kill when the line kills.
  for (const t of pipelines.flat()) for (const inner of substitutions(t)) scanLine(inner, scan, depth + 1, sink.v);
  if (!sink.v) return;
  // pgrep / pidof / `ps | grep` here supply the pids a kill acts on.
  for (const pl of parsed) {
    const progs = pl.map((w) => base(w[0] ?? ''));
    for (const words of pl) {
      const cmd = base(words[0] ?? '');
      if (cmd === 'pgrep') pushRequest(scan, parsePk('pgrep', words.slice(1), scan));
      else if (cmd === 'pidof') {
        const names = words.slice(1).filter((x) => !isFlag(x));
        if (names.some((n) => DYNAMIC.test(n))) scan.unevaluable = true;
        const ok = names.filter((n) => !DYNAMIC.test(n));
        if (ok.length > 0) scan.requests.push({ tool: 'pidof', patterns: ok, full: false, exact: true, ignoreCase: false, invert: false, all: false, literal: true });
      }
    }
    const psAt = progs.indexOf('ps');
    if (psAt >= 0) {
      const psWords = pl[psAt]!;
      if (psWords.includes('-p') || psWords.includes('-o') && psWords.includes('-p')) continue; // a given pid
      const greps = pl.slice(psAt + 1).map((w) => ({ cmd: base(w[0] ?? ''), w })).filter((x) => /^(grep|egrep|fgrep|rg|ag)$/.test(x.cmd)).map((x) => parseGrep(x.cmd, x.w.slice(1))).filter((g): g is NonNullable<typeof g> => g !== null);
      if (greps.length === 0) { scan.unevaluable = true; continue; }
      if (greps.some((g) => DYNAMIC.test(g.pattern))) { scan.unevaluable = true; continue; }
      scan.requests.push({ tool: 'grep', patterns: greps.map((g) => g.pattern), full: true, exact: false, ignoreCase: greps.some((g) => g.ignoreCase), invert: false, all: true, literal: greps.every((g) => g.literal) });
    }
  }
}

/** What a shell command asks to kill by name. Empty = nothing to check. */
export function scanKillByName(command: string): KillScan {
  const scan: KillScan = { requests: [], pids: [], unevaluable: false };
  scanLine(command, scan, 0, false);
  return scan;
}

const CLASSES: Record<string, string> = { alpha: 'a-zA-Z', digit: '0-9', alnum: 'a-zA-Z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', blank: ' \\t', punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9A-Fa-f' };
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** pgrep patterns are POSIX extended regexes; JavaScript's regex covers them but the bracket classes. Throws when the pattern does not compile. */
function toRegExp(pat: string, r: NameRequest): RegExp {
  let src = r.literal ? escapeRe(pat) : pat.replace(/\[:([a-z]+):\]/g, (_m, n: string) => CLASSES[n] ?? '');
  if (r.exact) src = `^(?:${src})$`;
  return new RegExp(src, r.ignoreCase ? 'i' : '');
}

function nameEquals(name: string, pat: string, ignoreCase: boolean): boolean {
  const a = ignoreCase ? name.toLowerCase() : name;
  const b = ignoreCase ? pat.toLowerCase() : pat;
  return a === b || a === b.slice(0, 15) || a === b.slice(0, 16);
}

function matches(r: NameRequest, p: ProcRow): boolean {
  const test = (pat: string): boolean => {
    if ((r.tool === 'killall' && r.literal) || r.tool === 'pidof') return nameEquals(p.name, pat, r.ignoreCase) || nameEquals(base(p.command.split(' ')[0] ?? ''), pat, r.ignoreCase);
    return toRegExp(pat, r).test(r.full ? p.command : p.name);
  };
  const hit = r.all ? r.patterns.every(test) : r.patterns.some(test);
  return r.invert ? !hit : hit;
}

/** The host's parent counts as the app only when it looks like one (an `.app` bundle or Electron): a host started from a shell does not make the shell's other jobs IDX's. */
function appRoots(procs: readonly ProcRow[], roots: SelfRoots): SelfRoots {
  const parent = procs.find((p) => p.pid === roots.ppid);
  return parent !== undefined && /\.app\/Contents\/|Electron/.test(parent.command) ? roots : { pid: roots.pid, ppid: 0 };
}

function ownKind(p: ProcRow, roots: SelfRoots): OwnKind | null {
  for (const m of SELF_KILL.markers) if (new RegExp(m.re).test(p.command)) return m.kind;
  if (p.pid === roots.pid) return 'host';
  if (roots.ppid > 1 && p.pid === roots.ppid) return 'app';
  if (roots.ppid > 1 && p.ppid === roots.ppid) return 'helper';
  return null;
}

const unreadable = (): SelfKillHit => ({ kind: 'unreadable', reason: SELF_KILL.copy.unreadable });

/**
 * The hold for one shell command, or null. `procs` is read by the caller only when `needsProcessList(command)` says so; null = unreadable.
 * Every pattern of every request is tried against every process; the first IDX process hit names the card. A literal pid is checked
 * against the process list and IDX's own pids. `definiteOnly` (Run without asking): only such a hit holds, never "could not tell".
 */
export function selfKillHit(command: string, procs: readonly ProcRow[] | null, roots: SelfRoots, opts: SelfKillOptions = {}): SelfKillHit | null {
  const definite = opts.definiteOnly === true;
  const scan = scanKillByName(command);
  const unsure = scan.unevaluable && !definite;
  if (scan.requests.length === 0 && scan.pids.length === 0 && !unsure) return null;
  const hostHit = (pid: number): SelfKillHit | null => (pid === roots.pid ? { kind: 'host', pid, reason: SELF_KILL.copy.held(SELF_KILL.copy.host) } : null);
  if (procs === null) {
    for (const pid of scan.pids) { const h = hostHit(pid); if (h) return h; }
    return scan.requests.length > 0 || unsure ? (definite ? null : unreadable()) : null;
  }
  roots = appRoots(procs, roots);
  for (const pid of scan.pids) {
    const p = procs.find((x) => x.pid === pid);
    const kind = p ? ownKind(p, roots) : null;
    if (kind !== null) return { kind, pid, reason: SELF_KILL.copy.held(SELF_KILL.copy[kind]) };
    if (!p) { const h = hostHit(pid); if (h) return h; }
  }
  for (const r of scan.requests) {
    for (const p of procs) {
      const kind = ownKind(p, roots);
      if (kind === null) continue;
      let hit = false;
      try { hit = matches(r, p); } catch { if (definite) continue; return unreadable(); }
      if (hit) {
        const pattern = r.patterns.find((pat) => { try { return matches({ ...r, patterns: [pat], invert: false }, p); } catch { return false; } }) ?? r.patterns[0];
        return { kind, pattern, pid: p.pid, reason: SELF_KILL.copy.held(SELF_KILL.copy[kind], pattern) };
      }
    }
  }
  return unsure ? unreadable() : null;
}

/** Cheap pre-check: does this command say anything about killing by name? (The host reads the process list only then.) */
export function needsProcessList(command: string, opts: SelfKillOptions = {}): boolean {
  if (!SELF_KILL.triggerWords.some((w) => command.includes(w))) return false;
  const scan = scanKillByName(command);
  return scan.requests.length > 0 || scan.pids.length > 0 || (scan.unevaluable && opts.definiteOnly !== true);
}

/** The shell command of a tool request (Bash and the other CLIs' shell tools), or null. */
export function shellCommandOf(tool: string, input: unknown): string | null {
  const t = APPROVALS.toolAlias[tool] ?? tool;
  if (t !== 'Bash' || typeof input !== 'object' || input === null) return null;
  const c = (input as { command?: unknown }).command;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) return (c as string[]).join(' ');
  return null;
}

/**
 * IDX-1729: one command, one notice. When a kill-by-name also matches the app's own processes, the self-kill notice already says it, so the
 * generic held-list notice for the same kill ("kill by name", `pkill`, `killall`) is folded into it: not shown, but named in `folded` so the audit row keeps both facts.
 */
export function foldSelfKillNotices<T extends { category: string; key: string }>(self: T | null, notices: readonly T[]): { shown: T[]; folded: string[] } {
  if (self === null) return { shown: [...notices], folded: [] };
  const kill = new Set(SELF_KILL.foldKeys as readonly string[]);
  const isKill = (n: T): boolean => n.category === 'system' && kill.has(n.key);
  return { shown: [self, ...notices.filter((n) => !isKill(n))], folded: notices.filter(isKill).map((n) => n.key) };
}
