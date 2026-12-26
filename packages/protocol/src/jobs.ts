/**
 * IDX-398 / IDX-399: background jobs a person would want to see, from the shell commands agents run. Pure (no Node, no DOM):
 * the host detects and watches detached jobs with it, the renderer names jobs and reads their progress with it.
 *
 * - `plainCommand`: a job's plain name from its command line ("python3 pull2.py", not "cd /a && nohup python3 /a/pull2.py > log 2>&1 &").
 * - `detectDetached`: the part of a shell command that keeps running after the call returns (`… &`, `nohup … &`), its log file and pid.
 * - `tailLines`: the last lines of a job's output as a terminal shows them (carriage-return progress collapsed, colour codes dropped).
 * - `parseProgress`: percent, ETA and an n/m count from a progress line (rclone, ffmpeg, npm, pytest, curl, plain "12/50").
 */
import { BACKGROUND_JOBS, BACKGROUND_WORK, STUCK_JOBS } from './config.js';

/** A command line without its heredoc bodies (`<<EOF … EOF`): they are data, not commands. */
function dropHeredocs(line: string): string {
  const out: string[] = [];
  let end: string | null = null;
  for (const l of line.split('\n')) {
    if (end !== null) { if (l.trim() === end) end = null; continue; }
    out.push(l);
    const m = /<<-?\s*['"]?([A-Za-z_][\w]*)['"]?/.exec(l);
    if (m) end = m[1]!;
  }
  return out.join('\n');
}

/** Split a shell line on `&&`, `||`, `;` and newlines that are outside quotes. A lone `&` is kept inside its part (see `splitBackground`). */
export function chainParts(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { cur += c; if (c === q && line[i - 1] !== '\\') q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ';' || c === '\n' || ((c === '&' || c === '|') && line[i + 1] === c)) { out.push(cur); cur = ''; if (c === '&' || c === '|') i++; continue; }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x !== '');
}

/**
 * One chain part split on lone `&` (outside quotes, not part of `&&`, `>&`, `&>` or `2>&1`): every piece but the last was sent to the
 * background. `a > log 2>&1 & echo $!` -> background ['a > log 2>&1'], rest 'echo $!'.
 */
export function splitBackground(part: string): { background: string[]; rest: string } {
  const pieces: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    if (q) { cur += c; if (c === q && part[i - 1] !== '\\') q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    const lone = c === '&' && part[i + 1] !== '&' && part[i + 1] !== '>' && part[i - 1] !== '>' && part[i - 1] !== '&';
    if (lone) { pieces.push(cur); cur = ''; continue; }
    cur += c;
  }
  return { background: pieces.map((x) => x.trim()).filter((x) => x !== ''), rest: cur.trim() };
}

/** Whitespace tokens, a quoted stretch kept together (quotes kept, as written). */
function tokens(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (const c of s) {
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (/\s/.test(c)) { if (cur !== '') out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur !== '') out.push(cur);
  return out;
}
const unquote = (t: string): string => t.replace(/^(["'])(.*)\1$/, '$2');

/** A path token cut to its base name (`/a/b/pull2.py` -> `pull2.py`, `~/x/` -> `x`); anything else is left alone. */
function baseName(tok: string): string {
  const raw = unquote(tok);
  if (!/^(?:\/|~\/|\.{1,2}\/)/.test(raw)) return tok;
  const parts = raw.split('/').filter((x) => x !== '');
  return parts.length > 0 ? parts[parts.length - 1]! : tok;
}

const REDIRECT = /^(\d*|&)(>>?|<)(&?\d*)$/;
const REDIRECT_JOINED = /^(\d*|&)(>>?|<)&?(.+)$/;

interface Parsed { words: string[]; redirects: { op: string; target: string }[] }
/** A simple command's words without wrappers (nohup, env, VAR=x, setsid, time, exec, caffeinate) and its redirections. */
function parseSimple(cmd: string): Parsed {
  // A heredoc body is not part of the command.
  const head = cmd.split('\n')[0]!.replace(/<<-?\s*['"]?\w+['"]?.*$/, '').trim();
  const toks = tokens(head);
  const words: string[] = [];
  const redirects: { op: string; target: string }[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t === '&') continue;
    const bare = REDIRECT.exec(t);
    if (bare) {
      // `2>&1` style (a descriptor, no file) or `> file` (the file is the next token).
      if (bare[3] !== '' && bare[3] !== '&') continue;
      const target = toks[i + 1];
      if (target !== undefined) { redirects.push({ op: bare[2]!, target: unquote(target) }); i++; }
      continue;
    }
    const joined = REDIRECT_JOINED.exec(t);
    if (joined && !/^\d+$/.test(joined[3]!)) { redirects.push({ op: joined[2]!, target: unquote(joined[3]!) }); continue; }
    words.push(t);
  }
  // Wrappers that only change how the real command runs.
  for (;;) {
    const w = words[0];
    if (w === undefined) break;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) { words.shift(); continue; }
    if ((BACKGROUND_JOBS.wrappers as readonly string[]).includes(w)) {
      words.shift();
      // Their own flags (`caffeinate -i`, `env -i`, `nice -n 10`).
      while (words[0]?.startsWith('-')) { const f = words.shift()!; if ((f === '-n' || f === '-s' || f === '-k') && words[0] !== undefined && !words[0].startsWith('-')) words.shift(); }
      // IDX-1495: `timeout 580 pnpm check:pr` runs pnpm; its time limit is not part of the name.
      if ((w === 'timeout' || w === 'gtimeout') && /^\d+(\.\d+)?[smhd]?$/.test(words[0] ?? '')) words.shift();
      continue;
    }
    break;
  }
  return { words, redirects };
}

/** The pieces a job may be named from: trivial helpers (`echo $!`, `disown`, `wait`, `sleep 1`) never name one. */
const isTrivial = (part: string): boolean => /^(echo\s+\$!|disown\b.*|wait\b.*|sleep\s+[\d.]+\s*|true|:)$/.test(part.trim())
  // IDX-1495: a line that only prints the exit status (`echo exit ${PIPESTATUS[0]}`, `echo "rc=$?"`) never names a job.
  || /^(echo|printf)\b[^|;&]*(\$\?|\$\{?PIPESTATUS)/.test(part.trim());

/**
 * ticket 632 / IDX-398: a job's plain name from a command line: its main command (the LAST meaningful one of a chain), without wrappers,
 * redirections or `&`, paths cut to base names ("python3 pull2.py"). A command that is only a redirection keeps it ("cat > pull2.py").
 * Text that is not a command comes back as it is.
 */
export function plainCommand(line: string): string {
  const parts = chainParts(dropHeredocs(line)).flatMap((p) => { const s = splitBackground(p); return [...s.background, ...(s.rest ? [s.rest] : [])]; });
  const main = [...parts].reverse().find((p) => !isTrivial(p)) ?? parts.at(-1) ?? line;
  const { words, redirects } = parseSimple(main);
  if (words.length === 0) return main.trim();
  const named = words.map(baseName);
  // `cat > pull2.py` writes a file: the file is its name. A program's log redirection never names it (`./up.sh > up.log` is `up.sh`).
  if (named.length === 1 && redirects.length > 0 && /^(cat|echo|printf|tee)$/.test(named[0]!)) {
    const r = redirects.find((x) => x.op !== '<' && x.target !== '/dev/null');
    if (r) return `${named[0]} ${r.op} ${baseName(r.target)}`;
  }
  return named.join(' ');
}

/**
 * IDX-1605: a name that is only a fragment of a command, never what the job is: a line that only prints (`echo GATE_EXIT=$?`) or only writes a
 * file (`cat > refetch.py`). The row says "Background job" instead and keeps the command as its quiet text.
 */
export const isFragmentName = (name: string): boolean => /^(echo|printf|tee)(\s|$)/.test(name.trim()) || /^cat\s*[>]/.test(name.trim());

const SCRIPT_EXT = new RegExp(`\\.(${BACKGROUND_JOBS.scriptExtensions.join('|')})$`, 'i');

/**
 * ticket 756: a short name when the CLI gave no description. A script is its own name (not `python3`), plus the folder that
 * tells two runs apart, plus flag arguments ("run_invites · anuj · count 10"). Anything that is not a script stays `plainCommand`.
 */
export function readableJobName(line: string): string {
  const plain = plainCommand(line);
  const parts = chainParts(dropHeredocs(line)).flatMap((p) => { const s = splitBackground(p); return [...s.background, ...(s.rest ? [s.rest] : [])]; });
  const main = [...parts].reverse().find((p) => !isTrivial(p)) ?? parts.at(-1) ?? line;
  const { words } = parseSimple(main);
  const idx = words.findIndex((w) => SCRIPT_EXT.test(unquote(w).split('/').pop() ?? ''));
  if (idx < 0) return plain;
  const segs = unquote(words[idx]!).split('/').filter((s) => s !== '');
  const file = segs.pop() ?? '';
  const stem = file.replace(SCRIPT_EXT, '');
  const identity = segs.find((s) => {
    if (s.startsWith('$') || s.startsWith('~') || s === '.' || s === '..') return false;
    if (/\d/.test(s)) return false;
    if (s.length < 2 || s.length > BACKGROUND_JOBS.plainNameSegmentMax) return false;
    if (s.includes('-') && s.length >= BACKGROUND_JOBS.plainNameBucketMin) return false;
    if ((BACKGROUND_JOBS.plainNameSkipDirs as readonly string[]).includes(s.toLowerCase())) return false;
    return /^[A-Za-z][A-Za-z0-9_-]*$/.test(s);
  });
  const args: string[] = [];
  for (let i = idx + 1; i < words.length; i++) {
    const w = unquote(words[i]!);
    const long = /^--([A-Za-z][\w-]*)(?:=(.*))?$/.exec(w);
    if (!long) continue;
    const value = long[2];
    const next = words[i + 1];
    if (value !== undefined) args.push(`${long[1]} ${value}`);
    else if (next !== undefined && !next.startsWith('-')) { args.push(`${long[1]} ${unquote(next)}`); i++; }
    else args.push(long[1]!);
  }
  return [stem, ...(identity ? [identity] : []), ...args].join(BACKGROUND_WORK.nameJoin);
}

export type EndlessKind = keyof typeof BACKGROUND_WORK.endlessKinds;

const ENDLESS: readonly { kind: EndlessKind; re: RegExp }[] = [
  { kind: 'watch', re: /^(?:(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?(?:\S+:)?watch\b|nodemon\b|tsx\s+watch\b|tsc\b.*\s--watch\b|vitest(?:\s+watch)?\s*$|jest\b.*\s--watch)/ },
  { kind: 'server', re: /^(?:python3?\s+-m\s+http\.server|http-server\b|live-server\b|uvicorn\b|gunicorn\b|flask\s+run\b|rails\s+s(?:erver)?\b|php\s+-S\b|ng\s+serve\b)/ },
  { kind: 'dev', re: /^(?:(?:pnpm|npm|yarn|bun)\s+(?:--?\S+\s+(?:\S+\s+)?)*(?:run\s+)?(?:\S+:)?(?:dev|start|serve|preview)\b|(?:npx\s+)?(?:next|vite|electron-vite|astro|nuxt|remix|svelte-kit|expo)\s+(?:dev|start|serve|preview)\b|(?:npx\s+)?vite\s*$|webpack(?:-dev)?(?:\s+serve|-server)\b)/ },
];

const GENERIC_DIRS = new Set(['', '.', '..', '~', 'src', 'app', 'apps', 'packages', 'tmp', 'work', 'users', 'home']);

/** The folder or package a command works in: `--filter x`, `--dir x`, `-C x`, `--prefix x`, else the last `cd x`. Scope and path cut off. */
function jobTarget(line: string): string | null {
  const text = dropHeredocs(line);
  const flag = /(?:^|\s)(?:--filter|-F|--dir|-C|--prefix|--cwd)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(text);
  let raw = flag ? (flag[1] ?? flag[2] ?? flag[3]) : undefined;
  if (raw === undefined) {
    for (const p of chainParts(text)) {
      const cd = /^cd\s+(.+)$/.exec(p.trim());
      if (cd) raw = unquote(tokens(cd[1]!)[0] ?? '');
    }
  }
  if (!raw) return null;
  const seg = raw.replace(/^@[^/]+\//, '').split('/').filter((x) => x !== '' && !x.startsWith('$')).pop() ?? '';
  const name = seg.replace(/[^A-Za-z0-9._-]/g, '');
  return GENERIC_DIRS.has(name.toLowerCase()) ? null : name;
}

/**
 * IDX-884: a job that never finishes on its own (a dev server, a watcher, a static server), named by what it is: "Console dev server".
 * The target comes from the command's folder or package; with none the name is just "Dev server". Null for any other command.
 */
export function endlessJob(command: string): { kind: EndlessKind; name: string } | null {
  const parts = chainParts(dropHeredocs(command)).flatMap((p) => { const s = splitBackground(p); return [...s.background, ...(s.rest ? [s.rest] : [])]; });
  const main = [...parts].reverse().find((p) => !isTrivial(p) && !/^cd\s/.test(p.trim()));
  if (main === undefined) return null;
  const { words } = parseSimple(main);
  const flat = words.map(unquote).join(' ');
  const hit = ENDLESS.find((e) => e.re.test(flat));
  if (!hit) return null;
  const target = jobTarget(command);
  const label = BACKGROUND_WORK.endlessKinds[hit.kind];
  const name = target ? `${target.charAt(0).toUpperCase()}${target.slice(1)} ${label}` : `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
  return { kind: hit.kind, name };
}

const clipWords = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.-]+$/, '')}…`;
};

/**
 * IDX-884: the short plain name for a job's row. A never-ending job is named by what it is; a short description the agent wrote is kept;
 * a long sentence is replaced by the name of its command (a script and its key arguments), else cut at a word. `command` may be absent.
 */
export function shortJobName(description: string, command?: string): string {
  const d = description.trim();
  if (d.length > 0 && d.length <= BACKGROUND_WORK.shortNameMax) return d;
  const endless = endlessJob(command ?? description);
  if (endless) return endless.name;
  if (d === '' && command) return clipWords(readableJobName(command), BACKGROUND_WORK.shortNameMax);
  const fromCommand = command ? readableJobName(command) : '';
  if (fromCommand !== '' && fromCommand.length <= BACKGROUND_WORK.shortNameMax && fromCommand !== command?.trim()) return fromCommand;
  return clipWords(d, BACKGROUND_WORK.shortNameMax);
}

/**
 * IDX-884: the progress bar of a row. Only real progress: never for a job that never finishes, and only a percentage (or n of m) on the
 * job's LATEST line, so an old "100%" above a stream of newer lines cannot freeze a bar. Null means no bar.
 */
export function progressBarPercent(lines: readonly string[], command?: string): number | null {
  if (command !== undefined && endlessJob(command)) return null;
  const last = lines.length > 0 ? lines[lines.length - 1]! : undefined;
  return last === undefined ? null : parseProgress([last]).percent;
}

export interface DetachedJob {
  /** The command that was sent to the background (as written). */
  command: string;
  /** Where its output goes (`> file`, `>> file`, `&> file`), as written; absent for /dev/null or no redirection. */
  logPath?: string | undefined;
  /** The pid the call printed for it (`[1] 123`, `PID: 123`, or a bare number when the command echoes `$!`), when it did. Never 0 or 1. */
  pid?: number | undefined;
  /** The folder a `cd` earlier in the same command moved to (as written); relative paths of the job start there. */
  dir?: string | undefined;
}

/**
 * IDX-398: the jobs a shell command left running after it returned: each `… &` piece (with or without nohup / setsid / disown) that the
 * same command does not `wait` for. `output` is what the call printed (the pid, when it was echoed). Empty when nothing was detached.
 */
export function detectDetached(command: string, output = ''): DetachedJob[] {
  const parts = chainParts(dropHeredocs(command));
  // A command that waits for what it started is not leaving anything running.
  if (parts.some((p) => { const s = splitBackground(p); return [...s.background, s.rest].some((x) => /^wait\b/.test(x.trim())); })) return [];
  let dir: string | undefined;
  const pieces: { piece: string; dir: string | undefined }[] = [];
  /** A background piece the same command ends itself (`kill %1`, `kill $!`, `kill $pid` after `pid=$!`): nothing is left running. */
  const killed = new Set<number>();
  const pidVars = new Set<string>();
  for (const p of parts) {
    const cd = /^cd\s+(.+)$/.exec(p.trim());
    if (cd) { const to = tokens(cd[1]!)[0]; if (to) dir = dir && !/^[/~]/.test(unquote(to)) ? `${dir}/${unquote(to)}` : unquote(to); continue; }
    const split = splitBackground(p);
    for (const piece of split.background) pieces.push({ piece, dir });
    for (const x of [...split.background, split.rest]) {
      const v = /^([A-Za-z_]\w*)=\$!$/.exec(x.trim());
      if (v) pidVars.add(v[1]!);
      const k = /^kill\b(.*)$/.exec(x.trim());
      if (!k) continue;
      for (const t of tokens(k[1]!).filter((w) => !w.startsWith('-'))) {
        const job = /^%(\d+)$/.exec(t);
        const ref = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(t);
        if (job) killed.add(Number(job[1]) - 1);
        else if (t === '%%' || t === '%+' || t === '$!') killed.add(pieces.length - 1);
        else if (ref && pidVars.has(ref[1]!)) killed.add(pieces.length - 1);
      }
    }
  }
  // A pid printed by the call: shells with job control print `[1] 123`; `echo $!` gives a bare number line. IDX-1861: a bare number is a pid
  // only when the command echoes `$!` (or a variable holding it): `lsof -t` and `curl -w '%{http_code}'` print bare numbers too.
  const body = dropHeredocs(command);
  const echoed = ['!', '\\{!\\}', ...[...pidVars].flatMap((v) => [`${v}\\b`, `\\{${v}\\}`])];
  const echoesPid = new RegExp(`\\b(?:echo|printf)\\b[^\\n;&|]*\\$(?:${echoed.join('|')})`).test(body);
  const pids = [
    ...[...output.matchAll(/^\s*(\[\d+\][+-]?\s+)?(\d{2,7})\s*$/gm)].filter((m) => m[1] !== undefined || echoesPid).map((m) => Number(m[2])),
    ...[...output.matchAll(/\bpid[:= ]+(\d{2,7})\b/gi)].map((m) => Number(m[1])),
  ].filter((n) => n > 1);
  const out: DetachedJob[] = [];
  pieces.forEach(({ piece, dir: at }, i) => {
    if (killed.has(i)) return;
    const { words, redirects } = parseSimple(piece);
    if (words.length === 0 || /^sleep$/.test(words[0]!) && words.length <= 2) return;
    const log = [...redirects].reverse().find((r) => r.op !== '<' && r.target !== '/dev/null' && !/^&?\d+$/.test(r.target));
    const pid = pieces.length === 1 ? pids[0] : pids[i];
    out.push({ command: piece, ...(log ? { logPath: log.target } : {}), ...(pid !== undefined ? { pid } : {}), ...(at ? { dir: at } : {}) });
  });
  return out;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007|\u001b[()][A-Za-z0-9]/g;

/**
 * IDX-399: the last `n` lines of a job's output the way a terminal shows them: a line redrawn with `\r` (progress bars) keeps only its last
 * drawing, colour codes and blank lines are dropped, each line is cut to `maxChars`.
 */
export function tailLines(text: string, n: number = BACKGROUND_JOBS.tailLines, maxChars: number = BACKGROUND_JOBS.tailLineMaxChars): string[] {
  const out: string[] = [];
  const lines = text.replace(ANSI, '').split('\n');
  for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
    const segs = lines[i]!.split('\r').map((s) => s.trimEnd());
    const shown = [...segs].reverse().find((s) => s.trim() !== '');
    if (shown === undefined) continue;
    // eslint-disable-next-line no-control-regex
    const clean = shown.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
    out.unshift(clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean);
  }
  return out;
}

/**
 * IDX-1410: a job's log for the Details view: the last `n` lines, blank lines kept (a log reads as written), colour codes and control
 * characters removed, a progress line rewritten with \r shown as its latest state, each line capped at `maxChars`.
 */
export function logLines(text: string, n: number = BACKGROUND_JOBS.logLines, maxChars: number = BACKGROUND_JOBS.logLineMaxChars): string[] {
  const lines = text.replace(ANSI, '').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-n).map((line) => {
    const segs = line.split('\r').map((x) => x.trimEnd());
    const shown = [...segs].reverse().find((x) => x.trim() !== '') ?? '';
    // eslint-disable-next-line no-control-regex
    const clean = shown.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
    return clean.length > maxChars ? `${clean.slice(0, maxChars - 1)}…` : clean;
  });
}

export interface JobProgress {
  /** 0 to 100, from "15%" or from an n/m count. */
  percent: number | null;
  /** As the job wrote it ("3m12s", "0:01:23"). */
  eta: string | null;
  /** "12/50" style counters. */
  done: number | null;
  total: number | null;
}

/** IDX-399: what a progress line says, newest line first (`lines` oldest first, as `tailLines` returns them). Unknown parts are null. */
export function parseProgress(lines: readonly string[] | string | undefined): JobProgress {
  const list = typeof lines === 'string' ? [lines] : [...(lines ?? [])];
  const out: JobProgress = { percent: null, eta: null, done: null, total: null };
  for (let i = list.length - 1; i >= 0; i--) {
    const line = list[i]!;
    if (out.percent === null) {
      const m = /(?:^|[^\d.])(\d{1,3}(?:\.\d+)?)\s?%/.exec(line);
      const n = m ? Number(m[1]) : NaN;
      if (n >= 0 && n <= 100) out.percent = Math.round(n);
    }
    if (out.eta === null) {
      const m = /\bETA[:\s]+(\d[\dhms:.]*(?:\s\d+[hms])*)/i.exec(line) ?? /\b(\d+(?:[hms]\s?\d*)+[hms]?|\d+:\d{2}(?::\d{2})?)\s+(?:left|remaining)\b/i.exec(line);
      if (m && m[1]!.trim() !== '-' && m[1]!.trim() !== '') out.eta = m[1]!.trim().replace(/[.,]$/, '');
    }
    if (out.done === null) {
      // "12/50", "[12/50]", "12 of 50" (not dates "10/27/2026", not fractions inside paths or sizes like "1.2 GiB / 8 GiB").
      const m = /(?:^|[\s[(])(\d{1,9})\s?(?:\/|of)\s?(\d{1,9})(?=$|[\s\]),:])(?!\s?\/)/.exec(line);
      if (m) {
        const d = Number(m[1]); const t = Number(m[2]);
        if (t > 0 && d <= t) { out.done = d; out.total = t; }
      }
    }
    if (out.percent !== null && out.eta !== null && out.done !== null) break;
  }
  if (out.percent === null && out.done !== null && out.total !== null) out.percent = Math.round((out.done / out.total) * 100);
  return out;
}

export interface StuckVerdict {
  kind: 'self-match' | 'idle';
  /** One plain line saying why (shown under the job). */
  reason: string;
}

/** `pgrep` options that take a value (the value is not the pattern). */
const PGREP_VALUE_FLAGS = 'uUgGPstF';

/**
 * IDX-687: the pattern of a `pgrep -f <pattern>` in `command` that also matches `command` itself (the shell running the command holds the
 * whole text in its own command line, so the pattern finds the waiting loop and never goes away), or null. Only when the command is a
 * polling loop (`until` / `while` with a `sleep`). `-x` and patterns built from variables are left alone; `[r]elease` style patterns do
 * not match their own text and are not flagged.
 */
export function selfMatchingPgrep(command: string): string | null {
  if (!/\b(?:until|while)\b/.test(command) || !/\bsleep\b/.test(command)) return null;
  const re = /\bpgrep\b/g;
  for (let m = re.exec(command); m; m = re.exec(command)) {
    let rest = command.slice(m.index + 'pgrep'.length);
    let fFlag = false;
    let exact = false;
    // Options first (`-f`, `-lf`, `-u rahul`); an option that takes a value also consumes that word.
    for (;;) {
      const f = /^\s+-([A-Za-z]+)(?=\s|["'])/.exec(rest);
      if (!f) break;
      if (f[1]!.includes('f')) fFlag = true;
      if (f[1]!.includes('x')) exact = true;
      rest = rest.slice(f[0].length);
      if (PGREP_VALUE_FLAGS.includes(f[1]!.at(-1)!)) rest = rest.replace(/^\s+\S+/, '');
    }
    if (!fFlag || exact) continue;
    const p = /^\s*(?:"([^"]*)"|'([^']*)'|([^\s;|&)]+))/.exec(rest);
    const pattern = p?.[1] ?? p?.[2] ?? p?.[3];
    if (!pattern || /\$|`/.test(pattern)) continue;
    let hit: boolean;
    try { hit = new RegExp(pattern).test(command); } catch { hit = command.includes(pattern); }
    if (hit) return pattern;
  }
  return null;
}

export interface StuckInput {
  /** The job's shell command (the starting call's input, else the task description). */
  command: string;
  /** Epoch ms of the job's start. */
  startedAt: number;
  now: number;
  /** Epoch ms of the last change in the job's output seen by the window; undefined = never watched. */
  outputChangedAt?: number | undefined;
  /** Minutes of silence before an idle job is flagged. */
  capMinutes: number;
  /**
   * IDX-758: the job's latest processor sample (percent). Absent = the host has not sampled this job, so silence alone is not enough.
   * A number above `cpuQuietPct` means the job is still working.
   */
  cpuPct?: number | undefined;
  /** How long the samples have stayed at or under `cpuQuietPct` (ms). */
  cpuQuietMs?: number | undefined;
  /** Minutes of ~0 processor use required. Defaults to `STUCK_JOBS.cpuQuietMin` (Settings passes the same minutes as `capMinutes`). */
  cpuQuietMin?: number | undefined;
}

/** One `ps -axo pid=,pgid=,pcpu=` row. */
export interface JobCpuRow { pid: number; pgid: number; cpu: number }

/** `ps` lines of `pid pgid %cpu`. A line that is not that shape is skipped. */
export function parseJobCpu(text: string): JobCpuRow[] {
  const out: JobCpuRow[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+([0-9]+(?:\.[0-9]+)?)\s*$/.exec(line);
    if (!m) continue;
    out.push({ pid: Number(m[1]), pgid: Number(m[2]), cpu: Number(m[3]) });
  }
  return out;
}

/**
 * IDX-758: processor use of one job. The exact pid always counts. When that pid leads its process group (`pgid === pid`), every member of
 * the group counts too (a job and the children it started). A pid that sits in someone else's group is not charged their work. Null when
 * the pid is not in the list.
 */
export function jobCpuPercent(pid: number, rows: readonly JobCpuRow[]): number | null {
  const self = rows.find((r) => r.pid === pid);
  if (!self) return null;
  const sum = self.pgid === pid ? rows.reduce((n, r) => (r.pgid === pid ? n + r.cpu : n), 0) : self.cpu;
  return Math.round(sum * 10) / 10;
}

/** Next quiet-since mark: a sample above the idle percent clears it; the first idle sample starts it. */
export function nextCpuQuiet(prevSince: number | null | undefined, pct: number, now: number): number | null {
  if (pct > STUCK_JOBS.cpuQuietPct) return null;
  return prevSince ?? now;
}

/**
 * IDX-687: is a running background job "Possibly stuck"? A polling loop that waits on its own command line is flagged at once; any other
 * job when its output has not changed for `capMinutes` (counted from the later of its start and the last change seen) AND its process has
 * used almost no processor time for `cpuQuietMin` (IDX-758). A job that is still working stays quiet. Never kills.
 * `ageText` formats a duration in ms for the one-line reason.
 */
export function detectStuck(i: StuckInput, ageText: (ms: number) => string = (ms) => `${Math.round(ms / 60_000)}m`): StuckVerdict | null {
  const pattern = selfMatchingPgrep(i.command);
  if (pattern !== null) return { kind: 'self-match', reason: STUCK_JOBS.copy.reasonSelfMatch(pattern) };
  const idleMs = i.now - Math.max(i.startedAt, i.outputChangedAt ?? 0);
  const cpuMin = i.cpuQuietMin ?? STUCK_JOBS.cpuQuietMin;
  const cpuQuiet = typeof i.cpuPct === 'number' && i.cpuPct <= STUCK_JOBS.cpuQuietPct && (i.cpuQuietMs ?? 0) >= cpuMin * 60_000;
  if (i.capMinutes > 0 && idleMs >= i.capMinutes * 60_000 && cpuQuiet) return { kind: 'idle', reason: STUCK_JOBS.copy.reasonIdle(ageText(idleMs)) };
  return null;
}

const clipName = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const firstLineOf = (s: string): string => s.split('\n').find((l) => l.trim() !== '')?.trim() ?? '';
/** IDX-1627: words a job's OUTPUT says ("done", "FAIL"), never a name for the job. */
const OUTPUT_WORDS = /^(done|finished|complete|completed|ok|okay|pass|passed|fail|failed|failure|error|exit|exited|success|ready|stopped)\b[\s.!:]*$/i;
interface JobNameFacts { toolUseId?: string | undefined; purpose?: string | undefined; description: string; summary?: string | undefined; error?: string | undefined }

/**
 * The job's name in words: the plain description the agent wrote on the call that started it, else the task's own description cut to its
 * first line. IDX-1627: a description that is only a word of the job's output ("done", or the very summary line) is never a name; the row
 * then says the untitled name. `inputOf` finds the starting call's input (undefined when that call is not loaded).
 */
export function jobTitleFrom(task: JobNameFacts, inputOf: (toolUseId: string) => unknown): string {
  if (task.toolUseId) {
    const input = inputOf(task.toolUseId) as { description?: unknown; command?: unknown } | null | undefined;
    const d = input?.description;
    const cmd = typeof input?.command === 'string' ? input.command : undefined;
    if (typeof d === 'string' && d.trim() !== '') return clipName(shortJobName(d, cmd), BACKGROUND_WORK.titleMaxChars);
    // The starting call is not loaded (only the newest page is): the sentence kept on the task names it.
    if (input === undefined && task.purpose) return clipName(shortJobName(task.purpose, task.description), BACKGROUND_WORK.titleMaxChars);
    // No sentence from the agent: a server or watcher still reads as what it is.
    const e = endlessJob(cmd ?? task.description);
    if (e) return e.name;
    if (cmd) { const n = readableJobName(firstLineOf(cmd)); if (n && !isFragmentName(n)) return clipName(n, BACKGROUND_WORK.titleMaxChars); }
  } else if (task.purpose) {
    return clipName(shortJobName(task.purpose, task.description), BACKGROUND_WORK.titleMaxChars);
  } else {
    const e = endlessJob(task.description);
    if (e) return e.name;
  }
  const line = firstLineOf(task.description);
  const fromOutput = OUTPUT_WORDS.test(line) || (line !== '' && (line === firstLineOf(task.summary ?? '') || line === firstLineOf(task.error ?? '')));
  const name = fromOutput ? '' : readableJobName(line);
  return clipName(name && !isFragmentName(name) ? name : BACKGROUND_WORK.untitled, BACKGROUND_WORK.titleMaxChars);
}
