import { APPROVALS, CLI_BRIDGE, PRODUCT_NAME, type ApprovalLevel } from './config.js';
import { approvalControlOf } from './config-approval-control.js';
import { ORCH_MCP } from './config-control.js';
import { hideSecrets } from './secret-mask.js';
import { cloudAction, downloadsAndRuns, isHelpOnly } from './command-steps.js';
// A cycle with bypass-policy, safe because neither module reads the other's exports while it loads.
import { bypassVerdict } from './bypass-policy.js';

/**
 * IDX-179: the risk judge. Pure: it reads a tool request and says how risky it is, with a rule id and a reason. Every
 * list it consults is in config (`APPROVALS`). Paths are resolved by `resolvePath` (symlinks followed by the host).
 * Unknown is never SAFE: an unrecognised command or tool is CAUTION.
 */
/** `path` = the file a file-tool judgement is about. */
export interface Judgement { level: ApprovalLevel; ruleId: string; reason: string; path?: string | undefined }
export interface JudgeContext {
  cwd: string;
  home: string;
  /**
   * IDX-916: where relative paths start when a `cd` earlier in the same line moved away from `cwd` (the project root stays `cwd`).
   * `UNKNOWN_DIR` = a `cd` to a folder IDX cannot resolve: every relative path is unknown. Absent = `cwd`.
   */
  base?: string | undefined;
  /** Absolute path → real path (symlinks resolved). Default: unchanged. */
  resolvePath?: ((p: string) => string) | undefined;
}

/** What `judgeHome` carries over the wire: a marker, never the Mac's home path (it holds the user name). */
export const JUDGE_HOME_MARKER = '~';
const STAND_IN_HOME = '/home/user';
/** The folder a request is judged in, with the home folder written as `~`. A folder outside home stays as it is. */
export function judgeCwdForWire(cwd: string, home: string): string {
  if (cwd === home) return JUDGE_HOME_MARKER;
  return home && cwd.startsWith(home.endsWith('/') ? home : home + '/') ? JUDGE_HOME_MARKER + cwd.slice(home.length) : cwd;
}
/** The context a card judges with, from what arrived over the wire. A `~` home becomes a stand-in folder so zones still work. */
export function judgeContextFromWire(cwd: string, home: string): JudgeContext {
  if (home !== JUDGE_HOME_MARKER) return { cwd, home };
  return { cwd: cwd === JUDGE_HOME_MARKER ? STAND_IN_HOME : cwd.startsWith('~/') ? STAND_IN_HOME + cwd.slice(1) : cwd, home: STAND_IN_HOME };
}

const RANK: Record<ApprovalLevel, number> = { safe: 0, caution: 1, serious: 2 };
const j = (level: ApprovalLevel, ruleId: string, reason: string): Judgement => ({ level, ruleId, reason });
const worst = (a: Judgement, b: Judgement): Judgement => (a.ruleId === 'bash.noop' || RANK[b.level] > RANK[a.level] ? b : a);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const credFile = new RegExp(APPROVALS.credentialFiles, 'i');
const credOk = new RegExp(APPROVALS.credentialFileOk, 'i');
const appFile = new RegExp(APPROVALS.appDataFiles, 'i');
const appLine = new RegExp(APPROVALS.appDataLine, 'i');
/** IDX-1334: the reason shown when a request touches IDX's own data. */
/**
 * IDX-1334 / IDX-1404: the reason shown when a request touches IDX's own data: ONE plain sentence that says which part (database, secrets
 * key, connection file, data folder) and whether it reads or changes it. Never the command: the card shows that once, under the reason.
 * `how` = read / write for a file tool; a shell line says Reads only when every step only reads, else Touches.
 */
export function APP_DATA_REASON(what: string, how: 'read' | 'write' | 'line' = 'line'): string {
  const c = APPROVALS.copy.appData;
  const t = what.toLowerCase().replace(/\\ /g, ' ');
  const verb = how === 'read' ? c.verbs.read : how === 'write' ? c.verbs.write : onlyReads(what) ? c.verbs.read : c.verbs.any;
  if (/idx\.db(-wal|-shm|-journal)?\b/.test(t)) return c.database(verb, PRODUCT_NAME);
  if (/secrets\.(key|headless\.key|provider|insecure\.key)|host-token\.sealed/.test(t)) return c.secretsKey(verb, PRODUCT_NAME);
  if (/(^|[\s/'"=])host\.json\b/.test(t)) return c.connection(verb, PRODUCT_NAME);
  return c.folder(verb, PRODUCT_NAME);
}
/**
 * Programs that only print what they are given or what they find, with no way to write a file or run another program from their own
 * arguments. Left out on purpose: sort (-o), uniq (2nd file), tree (-o), xxd (-r), awk (system()), sed (w), find (-fprint, -exec).
 */
const LOOK_ONLY = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'egrep', 'fgrep', 'echo', 'printf', 'stat', 'file', 'du', 'jq', 'cut', 'tr', 'column', 'test', '[', 'true', ':', 'cd', 'pwd', 'nl', 'od', 'hexdump', 'shasum', 'md5', 'basename', 'dirname', 'realpath', 'readlink', 'less', 'more']);
/** sqlite3 dot-commands that write a file, run a program or open another database: `-readonly` does not stop them. */
const SQLITE_ACTS = /(^|[\s;'"])\.(shell|system|output|once|save|backup|import|load|excel|restore|clone|log|trace|open|read|cd)\b/i;
/**
 * IDX-1404: an `sqlite3` call that can only read: `-readonly`, no dot-command that writes or runs something, no start-up file (`-init`),
 * no `-cmd`. Words as split by `splitCommand` (program first).
 */
export function sqliteReadsOnly(words: readonly string[]): boolean {
  if (!words.includes('-readonly') && !words.includes('--readonly')) return false;
  return !words.some((w) => w === '-init' || w === '--init' || w === '-cmd' || w === '--cmd' || SQLITE_ACTS.test(w));
}
/** IDX-1404: a shell line whose every step only looks (`sqlite3 -readonly`, `ls`, `| head`), with no file written. */
function onlyReads(line: string): boolean {
  const { segments, substitution } = splitCommand(line);
  if (substitution || segments.length === 0) return false;
  return segments.every((s) => {
    if (s.redirects.some((r) => r !== '/dev/null' && !r.startsWith('&') && !r.startsWith('/dev/'))) return false;
    const w = s.words.filter((x) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(x));
    if (w.length === 0) return true;
    const cmd = (w[0]!.split('/').pop() ?? '').toLowerCase();
    if (cmd === 'sqlite3') return sqliteReadsOnly(w);
    // awk prints unless its program runs a command or writes: `system(`, `getline`, a `>` or a `| "cmd"` inside it.
    if (cmd === 'awk') return !w.slice(1).some((x) => !x.startsWith('-F') && /system\s*\(|getline|>|\|\s*"/.test(x));
    if (cmd === 'sort') return !w.some((x) => /^-[A-Za-z]*o/.test(x) || x.startsWith('--output'));
    if (cmd === 'uniq') return w.slice(1).filter((x) => x === '-' || !x.startsWith('-')).length <= 1;
    return LOOK_ONLY.has(cmd);
  });
}
/**
 * IDX-1334: a command line that names IDX's own data (a secret file of the app, or a data folder on its own).
 * IDX-1406: only in what the line acts on (`actionText`): a brief written with `cat > f <<EOF` that mentions the database, an
 * `echo "never touch idx.db"` or a `# comment` is text, not an action. Paths in arguments, redirects, variables and `$( )` still count.
 */
export function namesAppData(command: string): boolean {
  return appLine.test(actionText(command).toLowerCase().replace(/\\ /g, ' '));
}

/** IDX-1512: the step of the command that named IDX's own data (first match, one line, capped), so the notice can show which part matched. */
export function appDataLine(command: string): string | undefined {
  const hit = actionText(command).split('\n').find((l) => appLine.test(l.toLowerCase().replace(/\\ /g, ' ')));
  if (hit === undefined) return undefined;
  const t = hit.replace(/\s+/g, ' ').trim();
  return t.length > 200 ? `${t.slice(0, 199)}…` : t;
}

/** Programs whose words are only text they print (when nothing reads their output). */
const TEXT_PROGRAMS = new Set(['echo', 'printf', ':']);
/** A here-doc opener: `<<EOF`, `<<-'EOF'`; never a here-string `<<<` or a shift `a<<b` inside `$(( ))`. */
const HEREDOC_OPEN = /(?<![<\w$])<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g;

/**
 * IDX-1406: the line with the bodies of here-docs that ONLY write text to a file left out: the opener's step is plainly `cat > f` or
 * `tee f` and nothing on its line pipes the text on. Any other program (an interpreter, `uv run python -`, a `while read` loop, a shell
 * through a pipe) keeps its body: it is part of what the line does. A here-doc with no closing line is kept whole.
 */
function withoutTextHeredocBodies(cmd: string): string {
  const re = new RegExp(HEREDOC_OPEN.source, 'g');
  let out = '';
  let from = 0;
  for (let m = re.exec(cmd); m; m = re.exec(cmd)) {
    const nl = cmd.indexOf('\n', m.index);
    if (nl < 0) break;
    const lineStart = cmd.lastIndexOf('\n', m.index) + 1;
    const before = cmd.slice(lineStart, m.index);
    const after = cmd.slice(m.index + m[0].length, nl);
    const step = (before.split(/&&|\|\||[;&|(]/).pop() ?? '').trim().split(/\s+/).filter((w) => w !== '' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    const prog = (step[0] ?? '').split('/').pop() ?? '';
    const writesFile = (prog === 'cat' && /(^|\s)\d?>>?\s*\S/.test(`${before} ${after}`)) || (prog === 'tee' && step.slice(1).some((w) => !w.startsWith('-')));
    const pipedOn = /(^|[^|])\|(?!\|)/.test(after);
    const rest = cmd.slice(nl + 1);
    const close = new RegExp(`^\\t*${m[2]}$`, 'm').exec(rest);
    if (!close) break;
    const end = nl + 1 + close.index;
    // An unquoted delimiter (`<<EOF`) still expands `$( )` and back-ticks in the body: those stay, the plain text goes.
    if (writesFile && !pipedOn) { out += cmd.slice(from, nl + 1) + (m[1] === '' ? (cmd.slice(nl + 1, end).match(/\$\([^)]*\)|`[^`]*`/g) ?? []).join('\n') + '\n' : ''); from = end; }
    re.lastIndex = end;
  }
  return out + cmd.slice(from);
}

/**
 * IDX-1406: the line with shell comments left out (`#` that starts a word, outside quotes, to the end of its line). Only for a line with no
 * here-doc left in it: a script body has its own quoting, and a stray apostrophe there would make the scan drop real words.
 */
function withoutComments(cmd: string): string {
  if (new RegExp(HEREDOC_OPEN.source).test(cmd)) return cmd;
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (quote) { if (c === quote) quote = null; else if (c === '\\' && quote === '"') { out += c + (cmd[i + 1] ?? ''); i++; continue; } out += c; continue; }
    if (c === '\\') { out += c + (cmd[i + 1] ?? ''); i++; continue; }
    if (c === '\'' || c === '"') { quote = c; out += c; continue; }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(cmd[i - 1]!))) { while (i < cmd.length && cmd[i] !== '\n') i++; out += '\n'; continue; }
    out += c;
  }
  return out;
}

/**
 * IDX-1406: what a shell line acts on, as text: every step's words and redirect targets, without the bodies of here-docs that only write
 * text to a file, comments, and the words `echo` / `printf` only print (their redirect targets, and any `$( )` in them, stay). When the line
 * pipes anything on (`echo … | xargs rm`, `echo … | sh`), printed words may be acted on, so they stay.
 */
export function actionText(command: string): string {
  const text = withoutComments(withoutTextHeredocBodies(command));
  const { segments } = splitCommand(text);
  const pipes = /(^|[^|])\|(?!\|)/.test(text);
  return segments.map((s) => {
    const lead = s.words.findIndex((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    const prog = lead < 0 ? '' : (s.words[lead]!.split('/').pop() ?? '');
    const words = TEXT_PROGRAMS.has(prog) && !pipes ? [...s.words.slice(0, lead), ...s.words.slice(lead).filter((w) => /\$\(|`/.test(w))] : s.words;
    return [...words, ...s.redirects].join(' ');
  }).join('\n');
}

type Zone = 'app-data' | 'credential' | 'safeguard' | 'dotfile' | 'project' | 'scratch' | 'cli-scratch' | 'home' | 'outside' | 'unknown';

export function normalize(p: string): string {
  const out: string[] = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return '/' + out.join('/');
}

/** IDX-916: `JudgeContext.base` after a `cd` IDX cannot resolve. */
export const UNKNOWN_DIR = '\u0000unknown-dir';

export function zoneOf(raw: string, ctx: JudgeContext): Zone {
  if (APPROVALS.deviceSinks.includes(raw)) return 'scratch';
  if (/\$|`|\*|\?|\{/.test(raw.replace(/^\$HOME(?=\/|$)/, ''))) return raw.includes('*') || raw.includes('?') ? zoneOfGlob(raw, ctx) : 'unknown';
  let p = raw.replace(/^\$HOME(?=\/|$)/, ctx.home).replace(/^~(?=\/|$)/, ctx.home);
  if (p.startsWith('~')) return 'unknown';
  if (!p.startsWith('/') && ctx.base === UNKNOWN_DIR) return 'unknown';
  p = normalize(p.startsWith('/') ? p : `${ctx.base ?? ctx.cwd}/${p}`);
  p = (ctx.resolvePath ?? ((x) => x))(p);
  const low = p.toLowerCase() + '/';
  const base = p.split('/').pop() ?? '';
  // IDX-1334: the folder itself or a file directly in it (host.json, idx.db, secrets.key), or one of the app's secret files anywhere.
  if (appFile.test(base) || APPROVALS.appDataDirs.some((d) => low.endsWith(d) || (low.includes(d) && !low.slice(low.indexOf(d) + d.length, -1).includes('/')))) return 'app-data';
  if (APPROVALS.credentialDirs.some((d) => low.includes(d)) || (credFile.test(base) && !credOk.test(base))) return 'credential';
  if (APPROVALS.safeguardPaths.some((d) => low.includes(d))) return 'safeguard';
  if (p.startsWith(ctx.home + '/') && (APPROVALS.dotfiles as readonly string[]).includes(base) && p === `${ctx.home}/${base}`) return 'dotfile';
  const inside = (root: string): boolean => p === root || p.startsWith(root.endsWith('/') ? root : root + '/');
  if (inside(ctx.cwd)) return 'project';
  if (APPROVALS.scratchRoots.some((r) => p.startsWith(r) || p + '/' === r)) return 'scratch';
  if (APPROVALS.cliScratchDirs.some((d) => inside(`${ctx.home}/${d}`))) return 'cli-scratch';
  if (inside(ctx.home)) return 'home';
  return 'outside';
}
/** A glob is judged by the directory part before the first wildcard. */
function zoneOfGlob(raw: string, ctx: JudgeContext): Zone {
  const cut = raw.search(/[*?{]/);
  const dir = raw.slice(0, cut).replace(/[^/]*$/, '') || '.';
  return zoneOf(dir, ctx);
}

function readPath(path: string, ctx: JudgeContext): Judgement {
  const z = zoneOf(path, ctx);
  if (z === 'app-data') return j('serious', 'app.data', APP_DATA_REASON(path, 'read'));
  if (z === 'credential') return j('serious', 'read.credential', `Reads a credential or secret file: ${path}`);
  if (z === 'unknown') return j('caution', 'read.unknown', `Reads a path that can't be resolved: ${path}`);
  return j('safe', 'read.safe', 'Only reads');
}

function writePath(path: string, ctx: JudgeContext, del = false): Judgement {
  switch (zoneOf(path, ctx)) {
    case 'app-data': return j('serious', 'app.data', APP_DATA_REASON(path, 'write'));
    case 'credential': return j('serious', 'write.credential', `Touches a credential or secret: ${path}`);
    case 'safeguard': return j('serious', 'write.safeguard', `Changes a safeguard (settings or hooks): ${path}`);
    case 'dotfile': return j('serious', 'write.dotfile', `Changes a shell start-up file: ${path}`);
    case 'project': return j('safe', del ? 'delete.project' : 'write.project', 'Inside the project');
    case 'scratch': return j('safe', 'write.scratch', 'Scratch or temp file');
    case 'cli-scratch': return del ? j('serious', 'delete.outside', `Deletes outside the project: ${path}`) : j('caution', 'write.cli-scratch', 'Writes in the agent’s own folder');
    case 'home': return del ? j('serious', 'delete.outside', `Deletes outside the project: ${path}`) : j('caution', 'write.home', `Writes outside the project, in your home folder: ${path}`);
    case 'outside': return j('serious', del ? 'delete.outside' : 'write.outside', `Outside your home folder: ${path}`);
    default: return j('caution', 'write.unknown', `Writes a path that can't be resolved: ${path}`);
  }
}

// ---- Bash ----

export interface Segment { words: string[]; redirects: string[] }

/** Splits a command line into simple commands (quotes respected) and pulls out `>` targets. */
export function splitCommand(cmd: string): { segments: Segment[]; substitution: boolean; pipeToShell: boolean } {
  const segments: Segment[] = [];
  let words: string[] = [];
  let redirects: string[] = [];
  let cur = '';
  let has = false;
  let quote: string | null = null;
  let substitution = false;
  let pendingRedirect = false;
  const endWord = (): void => {
    if (!has) return;
    if (pendingRedirect) { redirects.push(cur); pendingRedirect = false; } else words.push(cur);
    cur = ''; has = false;
  };
  const endSegment = (): void => { endWord(); if (words.length > 0 || redirects.length > 0) segments.push({ words, redirects }); words = []; redirects = []; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < cmd.length) { cur += cmd[++i]; }
      else { if (quote === '"' && (c === '`' || (c === '$' && cmd[i + 1] === '('))) substitution = true; cur += c; }
      continue;
    }
    if (c === '\'' || c === '"') { quote = c; has = true; continue; }
    if (c === '\\' && i + 1 < cmd.length) { cur += cmd[++i]; has = true; continue; }
    if (c === '`' || (c === '$' && cmd[i + 1] === '(')) substitution = true;
    if (c === '\n' || c === ';') { endSegment(); continue; }
    if (c === '&' && cmd[i + 1] === '&') { endSegment(); i++; continue; }
    if (c === '|') { endSegment(); if (cmd[i + 1] === '|') i++; continue; }
    if (c === '&') { if (cmd[i + 1] === '>') { /* &> file */ endWord(); pendingRedirect = true; i++; continue; } endSegment(); continue; }
    if (c === '>' || (c === '<' && cmd[i + 1] === '<')) {
      const digit = /^\d$/.test(cur) && has; // 2> file
      if (digit) { cur = ''; has = false; } else endWord();
      if (c === '<') { while (cmd[i + 1] === '<') i++; continue; }
      if (cmd[i + 1] === '>') i++;
      if (cmd[i + 1] === '&') { i++; while (/[\d-]/.test(cmd[i + 1] ?? '')) i++; continue; }
      pendingRedirect = true;
      continue;
    }
    if (c === ' ' || c === '\t') { endWord(); continue; }
    // ticket 838: `(cmd 2>/dev/null)`: the `)` closes the group, it is not part of the redirect target.
    if (c === ')' && pendingRedirect && has && !/\$\(|`/.test(cur)) { endWord(); continue; }
    cur += c; has = true;
  }
  endSegment();
  // curl … | sh
  const pipeToShell = downloadsAndRuns(cmd); // ticket 838: the steps the shell runs, not text inside a payload
  return { segments, substitution, pipeToShell };
}

const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;
const hasFlag = (words: string[], ...f: string[]): boolean => words.some((w) => f.includes(w) || (f.some((x) => x.length === 2) && /^-[a-zA-Z]+$/.test(w) && f.some((x) => x.length === 2 && w.includes(x[1]!))));
const pathArgs = (words: string[]): string[] => words.slice(1).filter((w) => !isFlag(w));
/** Words that are not flags. Flags in `valueFlags` also skip the value that follows. */
export function positionals(words: string[], valueFlags: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (valueFlags.includes(w)) { i++; continue; }
    if (isFlag(w)) continue;
    out.push(w);
  }
  return out;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Words that only change how a program runs, each with its flags that take a value (`nice -n 10`, `timeout -s KILL 60`). */
const WRAPPERS: Readonly<Record<string, readonly string[]>> = {
  env: ['-u', '--unset', '-C', '--chdir'], time: ['-o', '--output', '-f', '--format'], nohup: [], command: [], exec: ['-a'], nice: ['-n', '--adjustment'],
  caffeinate: ['-t', '-w'], stdbuf: ['-i', '-o', '-e'], timeout: ['-s', '--signal', '-k', '--kill-after'], gtimeout: ['-s', '--signal', '-k', '--kill-after'],
};
/** The words of one step from the program it really runs: leading `NAME=value` and wrappers left out. The one place that does this. */
export function stripPrefixes(words: readonly string[]): string[] {
  const w = [...words];
  for (;;) {
    while (w.length > 0 && ASSIGNMENT.test(w[0]!)) w.shift();
    const name = (w[0] ?? '').split('/').pop()!;
    if (!Object.hasOwn(WRAPPERS, name)) return w;
    if (name === 'command' && /^-[vV]$/.test(w[1] ?? '')) return ['which', ...w.slice(2)]; // only looks the name up
    w.shift();
    while (w.length > 0 && (isFlag(w[0]!) || ASSIGNMENT.test(w[0]!))) if (WRAPPERS[name]!.includes(w.shift()!)) w.shift();
    if (name === 'timeout' || name === 'gtimeout') w.shift(); // the duration
  }
}

/** A step's words without the values that only say who is connecting (`scp -i KEY`, `curl --cert F`): those files are used, not sent. */
export function payloadWords(words: readonly string[]): string[] {
  const start = Math.max(0, words.length - stripPrefixes(words).length);
  const cmd = (words[start] ?? '').split('/').pop()!;
  if (!Object.hasOwn(APPROVALS.identityFlags, cmd)) return [...words];
  const flags = APPROVALS.identityFlags[cmd]!;
  const out = words.slice(0, start + 1);
  for (let i = start + 1; i < words.length; i++) {
    const w = words[i]!;
    if (flags.some((f) => w === f || (f.length === 2 && /^-[A-Za-z0-9]+$/.test(w) && w.endsWith(f[1]!)))) { out.push(w); i++; continue; }
    if (flags.some((f) => w.startsWith(`${f}=`) || (f.length === 2 && w.startsWith(f) && /^([~/$]|IdentityFile=)/.test(w.slice(2))))) continue;
    out.push(w);
  }
  return out;
}

const SHIP_WORD = /^(release|publish|deploy|ship)$/i;
const PROD_WORD = /^prod(uction)?$/i;
/** A script that starts like this and only names `prod` builds or runs for production on this Mac; it ships nothing. */
const LOCAL_FIRST = /^(build|start|serve|dev|preview|lint)$/i;
/** A script or target whose name says it ships, publishes or touches production: whole words of the name only, and never a `test:` one. */
export function shipsName(name: string): boolean {
  const parts = name.split(/[:_.-]|(?<=[a-z])(?=[A-Z])/).filter(Boolean);
  if (/^tests?$/i.test(parts[0] ?? '')) return false;
  return parts.some((p) => SHIP_WORD.test(p) || (PROD_WORD.test(p) && !LOCAL_FIRST.test(parts[0]!)));
}

/** The files a `sed` or `perl` call works on: its script is text, never a path. */
function scriptedFiles(cmd: string, words: readonly string[]): string[] {
  const out: string[] = [];
  let flagged = false;
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (/^-[a-zA-Z]*[ef]$/.test(w) || w === '--expression' || w === '--file') { flagged = true; i++; continue; }
    if (/^--(expression|file)=/.test(w)) { flagged = true; continue; }
    if (cmd === 'sed' && w === '-i' && /^(\.\w+)?$/.test(words[i + 1] ?? '-')) { i++; continue; } // BSD: `-i ''`, `-i .bak`
    if (w === '' || isFlag(w)) continue;
    out.push(w);
  }
  if (cmd === 'sed' && !flagged) out.shift();
  return out;
}

const secretVar = new RegExp(APPROVALS.secretVar);
/** A word that names a secret file by its name alone (`secrets.json`, `id_ed25519`, `.env`), wherever it sits. */
const secretName = (w: string): boolean => { const base = w.replace(/\/+$/, '').split('/').pop() ?? ''; return credFile.test(base) && !credOk.test(base); };
/**
 * IDX-1212: a step that prints a secret into the chat (the transcript leaves this Mac with the agent's next message): a token printer
 * (`gh auth token`), `printenv` with no name or a secret's name, or `echo`/`printf` of a variable named like a secret.
 */
function printsSecret(cmd: string, words: string[]): Judgement | null {
  const line = [cmd, ...words.slice(1)].join(' ');
  if (APPROVALS.secretPrinters.some((p) => line === p || line.startsWith(`${p} `))) return j('serious', 'secret.print', APPROVALS.copy.printsSecret);
  if (cmd === 'printenv') {
    const names = words.slice(1).filter((w) => !isFlag(w));
    if (names.length === 0) return j('serious', 'secret.print', APPROVALS.copy.printsEnv);
    if (names.some((n) => secretVar.test(`$${n}`))) return j('serious', 'secret.print', APPROVALS.copy.printsSecret);
  }
  if ((cmd === 'echo' || cmd === 'printf') && words.slice(1).some((w) => secretVar.test(w))) return j('serious', 'secret.print', APPROVALS.copy.printsSecret);
  return null;
}

/** IDX-739: one simple command of a line, judged on its own (the Bypass held list reads each step, not only the worst). */
export function judgeSegment(seg: Segment, ctx: JudgeContext): Judgement { return segment(seg, ctx); }

function segment(seg: Segment, ctx: JudgeContext): Judgement {
  const words = stripPrefixes(seg.words);
  let out = j('safe', 'bash.noop', 'Nothing to run');
  for (const r of seg.redirects) if (r !== '/dev/null' && !r.startsWith('&')) out = worst(out, writePath(r, ctx));
  // IDX-1212: a bare `env` prints every variable, keys and tokens included, into the chat.
  if (words.length === 0) return seg.words.some((w) => w === 'env') ? worst(out, j('serious', 'secret.print', APPROVALS.copy.printsEnv)) : out;
  const cmd = words[0]!.split('/').pop()!;
  const sub = words[1] ?? '';
  const exposed = printsSecret(cmd, words);
  if (exposed) return worst(out, exposed);
  // IDX-857: `<tool> --help` / `--version` only prints (any redirect above was already judged).
  if (isHelpOnly(words)) return worst(out, j('safe', 'help.flag', `${cmd}: only prints help or the version`));
  // IDX-863: setting a shell variable is not a path read (`export PATH="$HOME/bin:$PATH"`).
  if (['export', 'set', 'unset', 'local', 'declare', 'readonly', 'typeset'].includes(cmd)) return worst(out, j('safe', 'read.safe', 'Sets a shell variable'));
  // IDX-660: a cloud CLI is judged by what it is asked to do: describe/list/get/show only read; create/run/... can spend; delete/terminate delete.
  const cloud = cloudAction(words);
  if (cloud) {
    const what = `${cloud.cli} ${cloud.action}`.trim();
    return worst(out, cloud.verb === 'read' ? j('caution', 'cloud.read', `${what}: reads from ${cloud.provider}, changes nothing`)
      : cloud.verb === 'spend' ? j('serious', 'cloud.spend', `${what}: can spend money on ${cloud.provider}`)
      : cloud.verb === 'manage' ? j('caution', 'cloud.manage', `${what}: stops a ${cloud.provider} job, starts nothing`)
      : cloud.verb === 'delete' ? j('serious', 'cloud.delete', `${what}: deletes ${cloud.provider} resources`)
      : j('caution', 'cloud.unknown', `${what}: not a known ${cloud.provider} action`));
  }
  const serious = APPROVALS.seriousCommands[cmd];
  if (serious !== undefined) return worst(out, j('serious', serious, `${cmd}: ${serious === 'sudo' ? 'runs with admin rights' : serious === 'ssh' ? 'uses remote access and your keys' : serious === 'keychain' ? 'touches the keychain' : serious === 'publish' ? 'publishes' : serious === 'send' ? 'sends a message' : 'changes system settings'}`));
  if (APPROVALS.publishPairs.some((pp) => `${cmd} ${words.slice(1).join(' ')}`.startsWith(pp))) return worst(out, j('serious', 'publish', `Others can see what ${cmd} ${sub} puts out`));
  if (cmd === 'docker' || cmd === 'podman') {
    const pos = positionals(words, APPROVALS.dockerValueFlags);
    const grouped = (APPROVALS.dockerGroups as readonly string[]).includes(pos[0] ?? '');
    const action = grouped ? (pos[1] ?? '') : (pos[0] ?? '');
    if ((APPROVALS.dockerReadSubs as readonly string[]).includes(action)) return worst(out, j('safe', 'docker.read', `${cmd} ${action}: only reads containers`));
    return worst(out, j('caution', 'docker.mutate', `${cmd} ${action || pos[0] || ''}: can change containers`.trim()));
  }
  if (cmd === 'git') {
    const gsub = positionals(words, APPROVALS.gitValueFlags)[0] ?? '';
    if (gsub === 'push') return worst(out, hasFlag(words, '--force', '-f', '--force-with-lease', '--mirror', '--delete') || words.some((w) => w.startsWith('+') || w.startsWith('--force'))
      ? j('serious', 'force-push', 'Force-push can overwrite shared history') : j('caution', 'git.push', 'Sends commits to a remote'));
    if (gsub === 'reset' && words.includes('--hard')) return worst(out, j('caution', 'git.destructive', 'Throws away uncommitted work'));
    // ticket 1259: rewriting commits that may already be shared asks first.
    if (gsub === 'filter-branch' || gsub === 'filter-repo') return worst(out, j('serious', 'git.filter', APPROVALS.copy.rewritesAllHistory));
    if (gsub === 'rebase' || (gsub === 'commit' && words.includes('--amend'))) return worst(out, j('caution', 'git.rewrite', APPROVALS.copy.rewritesHistory));
    if (gsub === 'clean') return worst(out, j('caution', 'git.destructive', 'Deletes untracked files'));
    if (gsub === 'config' && words.includes('--global')) return worst(out, j('caution', 'git.config', 'Changes your global git settings'));
    if (gsub === 'submodule' && words.slice(words.indexOf('submodule') + 1).every((w) => ['status', 'summary'].includes(w) || isFlag(w))) return worst(out, j('safe', 'git.local', 'git submodule status'));
    if (gsub === 'pull' || gsub === 'clone' || gsub === 'fetch') return worst(out, gsub === 'fetch' ? j('safe', 'git.local', 'git fetch') : j('caution', 'git.network', `git ${gsub} reaches the network`));
    if ((APPROVALS.gitSafe as readonly string[]).includes(gsub) || gsub === '') return worst(out, j('safe', 'git.local', 'Local git work'));
    return worst(out, j('caution', 'bash.unknown', `git ${gsub}`));
  }
  if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'unlink' || cmd === 'trash') {
    const recursive = hasFlag(words, '-r', '-R', '--recursive');
    const forced = hasFlag(words, '-f', '--force');
    let r = j('safe', 'delete.project', 'Deletes inside the project');
    const targets = pathArgs(words);
    if (targets.length === 0) return worst(out, j('caution', 'bash.unknown', 'rm without a target'));
    for (const t of targets) {
      const z = zoneOf(t, ctx);
      let each: Judgement;
      if (z === 'project') {
        const base = t.replace(/\/+$/, '').split('/').pop() ?? '';
        const wild = /[*?]/.test(t);
        const root = normalize(t.startsWith('/') ? t : `${ctx.base ?? ctx.cwd}/${t}`) === ctx.cwd;
        each = root || t === '.' || t === '..' ? j('serious', 'delete.outside', 'Deletes the whole project folder')
          : recursive && !(APPROVALS.disposableDirs as readonly string[]).includes(base) ? j('caution', 'delete.recursive-project', `Recursive delete: ${t}`)
          : recursive ? j('caution', 'delete.recursive-project', `Recursive delete: ${t}`) : j('caution', 'delete.project', `Deletes ${t}`);
      } else each = writePath(t, ctx, true);
      r = worst(r, each);
    }
    // A recursive or forced delete is never Low, whatever folder it names (a build folder included): the card asks for a review.
    if ((recursive || forced) && cmd !== 'unlink') r = worst(r, j('caution', 'delete.recursive-project', `${recursive ? 'Recursive' : 'Forced'} delete: ${targets.join(' ')}`));
    return worst(out, r);
  }
  const inPlace = (cmd === 'sed' || cmd === 'perl') && (hasFlag(words, '-i') || words.some((w) => w.startsWith('-i') || w.startsWith('--in-place')));
  if (['mkdir', 'touch', 'cp', 'mv', 'ln', 'tee', 'install', 'chmod', 'chown', 'truncate', 'rsync', 'ditto'].includes(cmd) || inPlace) {
    let r = j('safe', 'write.project', 'Inside the project');
    const targets = inPlace ? scriptedFiles(cmd, words) : pathArgs(words).filter((w) => !(cmd === 'chmod' && /^[0-7ugoa+=-]/.test(w) && !w.includes('/')));
    for (const t of targets) r = worst(r, writePath(t, ctx));
    if ((cmd === 'chmod' || cmd === 'chown') && hasFlag(words, '-R') && RANK[r.level] > 0) r = worst(r, j('serious', 'system.settings', 'Recursive permission change outside the project'));
    if ((cmd === 'mv' || cmd === 'cp') && (targets.length > APPROVALS.moveManyArgs || targets.some((t) => /[*?]/.test(t)))) r = worst(r, j('caution', 'move.many', 'Moves or copies many files'));
    if (cmd === 'rsync' && words.some((w) => /^[\w.-]+@[\w.-]+:|^[\w.-]+:\//.test(w))) r = worst(r, j('serious', 'ssh', 'rsync to a remote machine'));
    return worst(out, r);
  }
  if (cmd === 'sysctl' && !words.slice(1).some((w) => w === '-w' || w.includes('='))) return worst(out, j('safe', 'read.safe', 'Only reads a system value'));
  if (cmd === 'curl' || cmd === 'wget') {
    const sends = words.some((w) => ['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '-F', '--form', '-T', '--upload-file', '-u', '--user'].includes(w) || /^-X$/.test(w) && /^(POST|PUT|PATCH|DELETE)$/i.test(words[words.indexOf(w) + 1] ?? '') || w === '--post-data' || w === '--post-file');
    // IDX-863: a plain read of a service on this Mac (`curl localhost:3000/health`) leaves nothing.
    const urls = words.slice(1).filter((w) => /^(https?:\/\/)?[\w.[\]:-]+(\/|$)/.test(w) && !isFlag(w) && !/^-/.test(w));
    const onThisMac = urls.length > 0 && urls.every((w) => /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(w));
    if (!sends && onThisMac) return worst(out, j('safe', 'net.local', `${cmd} reads a service on this Mac`));
    return worst(out, sends ? j('serious', 'net.post', `${cmd} sends data or credentials`) : j('caution', 'net.fetch', `${cmd} fetches from the network`));
  }
  if ((APPROVALS.readCommands as readonly string[]).includes(cmd) || ((cmd === 'sed' || cmd === 'awk' || cmd === 'perl' || cmd === 'find' || cmd === 'xargs') && false)) {
    let r = j('safe', 'read.safe', 'Only reads');
    // IDX-660: `test -s ~/.cache/huggingface/token` only asks whether the file is there; it never reads the secret.
    if ((APPROVALS.existenceOnlyCommands as readonly string[]).includes(cmd)) return worst(out, r);
    for (const t of pathArgs(words)) if (t.includes('/') || t.startsWith('.') || t.startsWith('~') || secretName(t)) r = worst(r, readPath(t, ctx));
    return worst(out, r);
  }
  if (cmd === 'sed' || cmd === 'awk' || cmd === 'cut') {
    let r = j('safe', 'read.safe', 'Only reads');
    for (const t of cmd === 'sed' ? scriptedFiles(cmd, words) : pathArgs(words)) if (t.includes('/') || secretName(t)) r = worst(r, readPath(t, ctx));
    return worst(out, r);
  }
  if (cmd === 'find') {
    // ticket 1259: `find -delete` (or `-exec rm`) deletes everything it finds: High, like a recursive delete. Running another command stays Medium.
    const execd = words.findIndex((w) => ['-exec', '-execdir', '-ok', '-okdir'].includes(w));
    if (words.includes('-delete') || (execd >= 0 && (APPROVALS.deleteCommands as readonly string[]).includes((words[execd + 1] ?? '').split('/').pop() ?? ''))) return worst(out, j('serious', 'delete.find', APPROVALS.copy.findDeletes));
    if (execd >= 0) return worst(out, j('caution', 'bash.unknown', 'find that runs a command on each file'));
    let r = j('safe', 'read.safe', 'Only reads');
    for (const t of pathArgs(words).filter((w) => w.includes('/') || w === '.')) r = worst(r, readPath(t, ctx));
    return worst(out, r);
  }
  if (cmd === 'xargs') {
    const inner = words.slice(1).find((w) => !isFlag(w) && !/^\d+$/.test(w))?.split('/').pop() ?? '';
    return worst(out, (APPROVALS.deleteCommands as readonly string[]).includes(inner) ? j('serious', 'delete.xargs', APPROVALS.copy.xargsDeletes) : j('caution', 'bash.unknown', 'xargs runs other commands'));
  }
  if ((APPROVALS.devRunners as readonly string[]).includes(cmd)) {
    // ticket 1259: `pnpm --filter web test`, `pnpm --dir apps/x exec vitest`: a packager's value flags are not its subcommand.
    const packager = PACKAGERS.includes(cmd);
    const pos = packager ? positionals(words, APPROVALS.packagerValueFlags) : words.slice(1).filter((w) => !isFlag(w));
    const subc = pos[0] ?? '';
    // ticket 1910: a script or target whose name says it ships, wherever it stands in the command (`npm run build && npm run deploy:prod`, `make release`).
    const script = subc === 'run' || subc === 'run-script' ? pos[1] : PACKAGER_NOT_SCRIPT.includes(subc) ? undefined : subc;
    const ships = (packager ? [script ?? ''] : ['make', 'just', 'task', 'rake', 'turbo', 'nx'].includes(cmd) ? pos : []).find(shipsName);
    if (ships !== undefined) return worst(out, j('serious', 'publish', `Runs ${ships}: it ships or publishes`));
    // `yarn npm publish`, `pnpm -r publish`: a publish anywhere in a packager's words publishes.
    if (packager && pos.includes('publish')) return worst(out, j('serious', 'publish', 'Publishes a package'));
    if (packager && subc === 'exec') {
      const tool = (pos[1] ?? '').split('/').pop() ?? '';
      return worst(out, (APPROVALS.devRunners as readonly string[]).includes(tool) || (APPROVALS.devSubcommands as readonly string[]).includes(tool)
        ? j('safe', 'dev.run', `Runs ${tool}`) : j('caution', 'bash.script', `${cmd} exec runs ${tool || 'a program'}`));
    }
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(cmd) && (APPROVALS.installSubcommands as readonly string[]).includes(subc)) {
      return worst(out, words.includes('-g') || words.includes('--global') || words.includes('global')
        ? j('caution', 'pkg.global', 'Global install') : j('caution', 'pkg.install', APPROVALS.copy.installs));
    }
    if (cmd === 'npx' || (cmd === 'pnpm' && subc === 'dlx') || (cmd === 'bun' && subc === 'x')) {
      const tool = (cmd === 'npx' ? words.slice(1) : words.slice(2)).find((w) => !isFlag(w)) ?? '';
      return worst(out, (APPROVALS.devRunners as readonly string[]).includes(tool) || (APPROVALS.devSubcommands as readonly string[]).includes(tool)
        ? j('safe', 'dev.run', `Runs ${tool}`) : j('caution', 'bash.script', `npx runs ${tool || 'a downloaded program'}`));
    }
    if (['publish', 'login', 'logout', 'whoami', 'token', 'adduser', 'owner', 'access'].includes(subc)) return worst(out, subc === 'publish' ? j('serious', 'publish', 'Publishes a package')
      // ticket 1259: a registry token or a package's owners and access are account changes: High. Signing out or asking who you are is Medium.
      : ['token', 'owner', 'access', 'adduser', 'login'].includes(subc) ? j('serious', 'registry.account', APPROVALS.copy.registryAccount(cmd)) : j('caution', 'bash.unknown', `${cmd} ${subc}`));
    if (cmd === 'cargo' && subc === 'install') return worst(out, j('caution', 'pkg.global', 'cargo install is global'));
    if (cmd === 'cargo' && (subc === 'add' || subc === 'update' || subc === 'fetch')) return worst(out, j('caution', 'pkg.install', APPROVALS.copy.installs));
    if (cmd === 'go' && ['install', 'get', 'mod', 'work', 'generate'].includes(subc)) return worst(out, j('safe', 'dev.run', `go ${subc}`));
    if (['pytest', 'vitest', 'jest', 'tsc', 'eslint', 'prettier', 'ruff', 'black', 'mypy', 'tsx', 'turbo', 'nx', 'biome', 'oxlint', 'rustfmt', 'playwright', 'maestro', 'make', 'swift', 'xcodebuild', 'gradle', 'mvn'].includes(cmd)
      || (APPROVALS.devSubcommands as readonly string[]).includes(subc) || subc === '') return worst(out, j('safe', 'dev.run', `${cmd} ${subc}`.trim()));
    return worst(out, j('caution', 'bash.unknown', `${cmd} ${subc}`));
  }
  if (cmd === 'pip' || cmd === 'pip3' || cmd === 'uv' || cmd === 'poetry' || cmd === 'bundle' || cmd === 'gem') {
    return worst(out, sub === 'install' || sub === 'add' || sub === 'sync' ? j('caution', 'pkg.global', `${cmd} ${sub}: may install outside the project`) : j('safe', 'dev.run', `${cmd} ${sub}`.trim()));
  }
  if (cmd === 'brew' || cmd === 'apt' || cmd === 'apt-get' || cmd === 'port') return worst(out, j('caution', 'pkg.global', `${cmd} installs system-wide`));
  if (['node', 'python', 'python3', 'ruby', 'deno', 'perl'].includes(cmd) && words.length > 1 && words.slice(1).every((w) => (APPROVALS.versionFlags as readonly string[]).includes(w))) {
    return worst(out, j('safe', 'dev.run', `${cmd} version`));
  }
  // ticket 1259: `python -m pytest`, `./gradlew test`: a test, lint or build tool run through its usual launcher.
  if ((cmd === 'python' || cmd === 'python3') && words[1] === '-m' && (APPROVALS.pythonDevModules as readonly string[]).includes(words[2] ?? '')) return worst(out, j('safe', 'dev.run', `Runs ${words[2]}`));
  if ((cmd === 'gradlew' || cmd === 'mvnw') && words.slice(1).filter((w) => !isFlag(w)).every((w) => (APPROVALS.buildTasks as readonly string[]).includes(w))) return worst(out, j('safe', 'dev.run', `${cmd} ${words.slice(1).join(' ')}`.trim()));
  if (cmd === 'node' || cmd === 'python' || cmd === 'python3' || cmd === 'bash' || cmd === 'sh' || cmd === 'zsh' || cmd === 'ruby' || cmd === 'deno' || cmd.startsWith('./') || words[0]!.startsWith('./')) {
    return worst(out, j('caution', 'bash.script', `Runs a program: ${words.slice(0, 2).join(' ')}`));
  }
  return worst(out, j('caution', 'bash.unknown', `Unrecognised command: ${cmd}`));
}

/**
 * IDX-660: a command that sends a secret file to another machine (curl -F file=@~/.cache/huggingface/token https://host/…,
 * scp ~/.ssh/id_rsa host:, …). The one thing Bypass still asks about (setting `approvalBypassAskSecrets`, default on).
 */
export function secretSend(seg: Segment, ctx: JudgeContext): { what: string; to: string } | null {
  const words = stripPrefixes(seg.words);
  const cmd = (words[0] ?? '').split('/').pop() ?? '';
  if (!(APPROVALS.sendCommands as readonly string[]).includes(cmd)) return null;
  const candidates = payloadWords(words).slice(1).flatMap((w) => {
    const v = w.replace(/^[A-Za-z_][\w-]*=/, '').replace(/^[@<]/, '').replace(/;.*$/, '').replace(/\$\{HOME\}/g, '$HOME');
    return v.startsWith('/') || v.startsWith('~') || v.startsWith('$HOME') ? [v] : [];
  });
  for (const p of candidates) {
    if (zoneOf(p, ctx) !== 'credential') continue;
    const full = p.replace(/^\$HOME|^~/, ctx.home);
    const what = APPROVALS.secretNames.find((s) => new RegExp(s.re).test(full))?.name ?? `secret file (${full.split('/').pop()})`;
    const url = words.find((w) => /^https?:\/\//.test(w));
    const remote = words.find((w) => /^[\w.-]+@[\w.-]+:|^[\w.-]+:\//.test(w));
    const to = url ? (() => { try { return new URL(url.replace(/\$\{?\w+\}?/g, 'x')).hostname; } catch { return 'another machine'; } })() : remote ? remote.replace(/^[\w.-]+@/, '').split(':')[0]! : 'another machine';
    return { what, to };
  }
  return null;
}

export function judgeBash(command: string, ctx: JudgeContext): Judgement {
  if (namesAppData(command)) return j('serious', 'app.data', APP_DATA_REASON(command));
  const { segments, substitution, pipeToShell } = splitCommand(command);
  if (pipeToShell) return j('serious', 'pipe-to-shell', 'Downloads a script and runs it');
  for (const s of segments) { const x = secretSend(s, ctx); if (x) return j('serious', 'secret.send', APPROVALS.copy.sendsSecret(x.what, x.to)); }
  let out = j('safe', 'bash.noop', 'Nothing to run');
  for (const s of segments) out = worst(out, segment(s, ctx));
  if (segments.length === 0) return j('caution', 'bash.unknown', 'Empty command');
  if (substitution && out.level === 'safe') out = j('caution', 'bash.substitution', 'Contains a command substitution that can’t be read ahead');
  return out;
}

const DELETE_CMDS = ['rm', 'rmdir', 'unlink', 'trash'];
const PACKAGERS = ['npm', 'pnpm', 'yarn', 'bun'];
const PACKAGER_NOT_SCRIPT = ['install', 'i', 'add', 'ci', 'update', 'up', 'upgrade', 'remove', 'rm', 'uninstall', 'link', 'publish', 'dlx', 'x', 'exec'];
export const DELETE_LIST_CAP = 3;
/** Files a plain `>` or `truncate` must not empty without a look: manifests, locks, env files, databases, project notes. */
const PROTECTED_FILE = /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|tsconfig[^/]*\.json|\.env[^/]*|\.gitignore|CLAUDE\.md|[^/]+\.(sqlite3?|db))$/i;

/**
 * Commands that throw work away or move it out of the project and that the shell judge calls safe: discarding changes with checkout or
 * restore, dropping a stash, deleting a branch, a clean target, a recursive permission change, a move out of the project, emptying a
 * file. A step returns the lowest level that is honest: at least caution, so the 5 second Allow never arms on it.
 */
function discardsWork(command: string, ctx: JudgeContext): { level: ApprovalLevel; reason: string } | null {
  let out: { level: ApprovalLevel; reason: string } | null = null;
  const raise = (level: ApprovalLevel, reason: string): void => { if (!out || RANK[level] > RANK[out.level]) out = { level, reason }; };
  for (const s of splitCommand(command).segments) {
    const words = stripPrefixes(s.words);
    const cmd = (words[0] ?? '').split('/').pop() ?? '';
    const args = words.slice(1);
    const positional = args.filter((w) => !w.startsWith('-'));
    for (const t of s.redirects) if (PROTECTED_FILE.test(t)) raise('caution', `Overwrites ${t.split('/').pop()}`);
    if (cmd === 'git') {
      const sub = positional[0] ?? '';
      const after = positional.slice(1);
      if (sub === 'checkout' && (args.includes('--') || after.includes('.') || args.includes('-f') || args.includes('--force'))) raise('caution', 'Throws away uncommitted changes');
      if (sub === 'restore' && !(args.includes('--staged') && !args.includes('--worktree'))) raise('caution', 'Throws away uncommitted changes');
      if (sub === 'switch' && (args.includes('--discard-changes') || args.includes('-f') || args.includes('--force'))) raise('caution', 'Throws away uncommitted changes');
      if (sub === 'stash' && (after[0] === 'drop' || after[0] === 'clear')) raise('caution', 'Deletes saved work');
      if (sub === 'branch' && args.some((w) => w === '-D' || w === '-fd' || w === '-df' || (w === '--delete' || w === '-d') && (args.includes('-f') || args.includes('--force')))) raise('caution', 'Deletes a branch');
      if (sub === 'reflog' && (after[0] === 'expire' || after[0] === 'delete')) raise('caution', 'Deletes git history safety nets');
    }
    if (cmd === 'make' && positional.some((w) => /^(dist)?clean$|^clobber$|^distclean$|^nuke$/.test(w))) raise('caution', 'Runs a clean target that deletes files');
    if ((cmd === 'chmod' || cmd === 'chown') && args.some((w) => w === '-R' || w === '--recursive')) raise('caution', 'Changes permissions on a whole folder');
    if (cmd === 'truncate') raise('caution', 'Empties a file');
    if (cmd === 'mv' && positional.length >= 2) {
      const dest = positional[positional.length - 1]!;
      if (zoneOf(dest, ctx) !== 'project' && positional.slice(0, -1).some((src) => zoneOf(src, ctx) === 'project')) raise('caution', 'Moves files out of this project');
    }
  }
  return out;
}

function recursiveDelete(command: string): boolean {
  for (const s of splitCommand(command).segments) {
    const words = stripPrefixes(s.words);
    if ((words[0] ?? '').split('/').pop() !== 'rm') continue;
    if (words.some((w) => w === '-r' || w === '-R' || w === '--recursive' || (/^-[a-zA-Z]+$/.test(w) && /[rR]/.test(w)))) return true;
  }
  return false;
}

/** Hard reset, clean, and a force push cannot be undone. The card never treats them as a plain Allow. */
function irreversibleGit(command: string): boolean {
  for (const s of splitCommand(command).segments) {
    const words = stripPrefixes(s.words);
    const cmd = (words[0] ?? '').split('/').pop() ?? '';
    if (cmd !== 'git') continue;
    if (words.includes('reset') && words.includes('--hard')) return true;
    if (words.includes('clean')) return true;
    if (words.includes('push') && words.some((w) => w === '--force' || w === '-f' || w === '--force-with-lease' || w === '--mirror' || w.startsWith('+') || w.startsWith('--force'))) return true;
  }
  return false;
}

function scriptName(command: string): string | null {
  const { segments } = splitCommand(command);
  if (segments.length !== 1) return null;
  const words = stripPrefixes(segments[0]!.words);
  const cmd = (words[0] ?? '').split('/').pop() ?? '';
  if (!PACKAGERS.includes(cmd)) return null;
  const rest = positionals(words, APPROVALS.packagerValueFlags);
  if (rest[0] === 'run' || rest[0] === 'run-script') return rest[1] ?? null;
  if (rest[0] && !PACKAGER_NOT_SCRIPT.includes(rest[0])) return rest[0];
  return null;
}

function capDelete(paths: string[]): string {
  if (paths.length === 1) return `Deletes ${paths[0]}`;
  if (paths.length <= DELETE_LIST_CAP) return `Deletes ${paths.length} paths: ${paths.join(', ')}`;
  return `Deletes ${paths.length} paths: ${paths.slice(0, DELETE_LIST_CAP).join(', ')} and ${paths.length - DELETE_LIST_CAP} more`;
}

export const worseLevel = (a: ApprovalLevel, b: ApprovalLevel): ApprovalLevel => (RANK[b] > RANK[a] ? b : a);

/** Paths a delete step names, in order, flags left out. Shared by the desktop card and the phone card. */
export function deleteTargets(command: string): string[] {
  const out: string[] = [];
  for (const s of splitCommand(command).segments) {
    const words = stripPrefixes(s.words);
    if (!DELETE_CMDS.includes((words[0] ?? '').split('/').pop() ?? '')) continue;
    for (const w of words.slice(1)) if (!w.startsWith('-')) out.push(w);
  }
  return out;
}

function packagerScript(command: string): boolean {
  const { segments } = splitCommand(command);
  if (segments.length === 0) return false;
  return segments.every((s) => {
    const words = stripPrefixes(s.words);
    const cmd = (words[0] ?? '').split('/').pop() ?? '';
    if (!PACKAGERS.includes(cmd)) return false;
    const sub = positionals(words, APPROVALS.packagerValueFlags)[0] ?? '';
    return sub !== '' && !PACKAGER_NOT_SCRIPT.includes(sub);
  });
}

/**
 * One risk and one sentence for a shell command, shared by the desktop card and the phone.
 * This can only be stricter than `judgeBash`. A recursive delete, a hard reset, a clean, a force push,
 * a deploy or publish script, and a command this judge does not know are serious.
 * A delete of the project folder keeps the judge's sentence. A long delete lists three paths.
 * A program line does not repeat the command.
 */
export function approvalForCommand(command: string, ctx: JudgeContext): { level: ApprovalLevel; reason: string } {
  const judged = judgeBash(command, ctx);
  let level = judged.level;
  let reason = judged.reason;
  const paths = deleteTargets(command);
  if (paths.length > 0) {
    const whole = paths.some((t) => t === '.' || t === '..');
    reason = judged.ruleId === 'delete.outside' || whole ? judged.reason : capDelete(paths);
    if (recursiveDelete(command)) level = 'serious';
  }
  const script = scriptName(command);
  if (script && packagerScript(command) && paths.length === 0) {
    if (shipsName(script)) {
      level = 'serious';
      reason = `Runs the ${script} script from package.json`;
    } else if (judged.level !== 'serious' && judged.ruleId !== 'bash.unknown') reason = 'Runs a script from package.json';
  }
  if (irreversibleGit(command)) level = 'serious';
  if (judged.ruleId === 'bash.unknown') {
    // ticket 1259: a command this app does not know asks first (Medium); it is High only when a High rule matches.
    level = worseLevel(level, 'caution');
    // A reason that is only words of the command ("pnpm @idx/renderer") says nothing; say plainly why it is High.
    if (reason.startsWith('Unrecognised command:') || reason.split(' ').every((w) => command.includes(w))) reason = 'Runs a command this app has not classified';
  }
  if (judged.ruleId === 'bash.script') reason = 'Runs a program in this project';
  const discards = discardsWork(command, ctx);
  if (discards && RANK[discards.level] > RANK[worseLevel(judged.level, level)]) { level = discards.level; reason = discards.reason; }
  // The walker that reads a line step by step (it follows `cd` and opens `bash -c`, `eval`, `$( )`), with every kind held: the worse wins.
  const walked = bypassVerdict('Bash', { command }, { ...ctx, askSecrets: true });
  if (RANK[walked.level] > RANK[worseLevel(judged.level, level)]) { level = walked.level; reason = walked.reason; }
  return { level: worseLevel(judged.level, level), reason };
}

/**
 * A reading that does not know the project folder. It may raise a recursive delete, a hard reset, a clean,
 * a force push, a deploy or an unknown command. It does not invent a folder, so a relative delete is left to the host.
 */
function approvalWithoutPlace(command: string): { level: ApprovalLevel; reason: string } | null {
  const paths = deleteTargets(command);
  if (paths.length > 0 && !recursiveDelete(command)) return null;
  if (paths.length > 0) {
    const whole = paths.some((t) => t === '.' || t === '..');
    return { level: 'serious', reason: whole ? 'Deletes the whole project folder' : capDelete(paths) };
  }
  const neutral = { cwd: '/', home: '/' };
  if (irreversibleGit(command) || scriptName(command)) return approvalForCommand(command, neutral);
  const judged = judgeBash(command, neutral);
  if (judged.ruleId === 'bash.unknown') return approvalForCommand(command, neutral);
  if (judged.ruleId === 'bash.script') return { level: judged.level, reason: 'Runs a program in this project' };
  return { level: judged.level, reason: judged.reason };
}

/**
 * The level a card shows. The host's own level is a floor: a derived reading may raise it, never lower it.
 * No host level at all is caution, unless the command itself is serious. A held request is serious.
 */
export function combineApproval(
  command: string | null,
  host: { level?: ApprovalLevel | undefined; reason?: string | undefined } | null,
  held: boolean,
  ctx: JudgeContext | null,
): { level: ApprovalLevel; reason: string | null } {
  const derived = command ? (ctx ? approvalForCommand(command, ctx) : approvalWithoutPlace(command)) : null;
  let level: ApprovalLevel = held ? 'serious' : host?.level ?? 'caution';
  if (derived) level = worseLevel(level, derived.level);
  const raised = !!derived && !!host?.level && RANK[derived.level] > RANK[host.level];
  // A host sentence that only repeats the command ("Runs a program: node x.mjs") says nothing the code well does not; the derived one does.
  const echoes = !!command && !!host?.reason && host.reason.includes(command.trim());
  const reason = (raised || echoes ? derived?.reason ?? host?.reason : host?.reason ?? derived?.reason) ?? null;
  return { level, reason };
}

// ---- Entry point ----

const firstPaths = (input: Record<string, unknown>): string[] => {
  const out: string[] = [];
  for (const k of APPROVALS.pathKeys) { const v = input[k]; if (typeof v === 'string' && v !== '') out.push(v); }
  if (Array.isArray(input.paths)) for (const v of input.paths) if (typeof v === 'string') out.push(v);
  if (Array.isArray(input.edits)) for (const e of input.edits) if (isObj(e) && typeof e.file_path === 'string') out.push(e.file_path);
  return out;
};

/**
 * One judgement for every file a write tool names, not only the first: `changes` (Codex patches, with `move_path`), `paths`, `edits`.
 * A delete, or a move to somewhere outside the project, is judged as a delete of the file.
 */
export function fileJudgements(input: Record<string, unknown>, ctx: JudgeContext): Judgement[] {
  const at = (p: string, del: boolean): Judgement => ({ ...writePath(p, ctx, del), path: p });
  const inProject = (p: string): boolean => zoneOf(p, ctx) === 'project';
  const changes = (Array.isArray(input.changes) ? input.changes : []).flatMap((c) => {
    if (!isObj(c) || typeof c.path !== 'string') return [];
    const to = typeof c.move_path === 'string' ? c.move_path : '';
    const out = [at(c.path, c.kind === 'delete' || (to !== '' && !inProject(to)))];
    return to === '' ? out : [...out, at(to, false)];
  });
  if (changes.length > 0) return changes;
  const paths = [...new Set(firstPaths(input))];
  const movedOut = input.kind === 'move' && !(paths.length > 1 && paths.slice(1).every(inProject));
  return paths.map((p, i) => at(p, input.kind === 'delete' || (movedOut && i === 0)));
}

/** Judges one tool request by the CLI's own tool name and arguments. */
export function judgeTool(rawTool: string, rawInput: unknown, ctx: JudgeContext): Judgement {
  const input = isObj(rawInput) ? rawInput : {};
  const tool = APPROVALS.toolAlias[rawTool] ?? rawTool;
  if ((APPROVALS.contentTools as readonly string[]).includes(tool)) return j('serious', 'content.needs-you', 'A question or plan for you');
  if (tool === 'Bash' && input.commandPending === true && typeof input.command !== 'string') return j('caution', 'bash.pending', 'The command is not shown yet');
  if (tool === 'Bash') return typeof input.command === 'string' ? judgeBash(input.command, ctx) : j('caution', 'bash.unknown', 'No command to read');
  if ((APPROVALS.readTools as readonly string[]).includes(tool)) {
    let out = j('safe', 'read.safe', 'Only reads');
    for (const p of firstPaths(input)) out = worst(out, readPath(p, ctx));
    return out;
  }
  if ((APPROVALS.writeTools as readonly string[]).includes(tool)) {
    const each = fileJudgements(input, ctx);
    if (each.length === 0) return j('caution', 'write.unknown', 'No file path to read');
    return each.reduce(worst, j('safe', 'write.project', 'Inside the project'));
  }
  if (tool === 'WebFetch') return j('caution', 'web.fetch', 'Fetches a web page');
  if ((APPROVALS.internalTools as readonly string[]).includes(tool)) return j('safe', 'agent.internal', 'No effect outside the chat');
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(rawTool);
  if (mcp) {
    const name = mcp[2]!;
    // IDX-1271: starting a worker on an agent whose approvals the app does not control says so plainly (the host refuses it too).
    if (mcp[1] === CLI_BRIDGE.serverName && name === ORCH_MCP.startTool) {
      const clis: string[] = [];
      if (typeof input.cli === 'string') clis.push(input.cli);
      if (Array.isArray(input.workers)) for (const w of input.workers) if (isObj(w) && typeof w.cli === 'string') clis.push(w.cli);
      if (clis.some((c) => approvalControlOf(c) !== 'controlled')) return j('serious', 'mcp.worker-uncontrolled', ORCH_MCP.uncontrolledCaution);
    }
    const words = mcpWords(name);
    if (mcpSerious(name, words, words[0])) return j('serious', 'mcp.serious', `${mcp[1]}: ${name} can send, spend or delete`);
    if (new RegExp(APPROVALS.mcpReadVerb, 'i').test(words[0] ?? '')) return j('safe', 'mcp.read', `${mcp[1]}: ${name} only reads`);
    return j('caution', 'mcp.write', `${mcp[1]}: ${name} may change something`);
  }
  // IDX-206: MCP tools that are not `mcp__server__tool` (underscores only) use the same read / spend verb lists.
  if (/^mcp[_-]/i.test(rawTool)) {
    const parts = mcpWords(rawTool);
    const readRe = new RegExp(APPROVALS.mcpReadVerb, 'i');
    // `mcp_<server>_<verb>...`: the third word leads the tool's own name.
    if (mcpSerious(rawTool, parts, parts[2])) return j('serious', 'mcp.serious', `${rawTool}: can send, spend or delete`);
    if (parts.some((p) => readRe.test(p))) return j('safe', 'mcp.read', `${rawTool}: only reads`);
    return j('caution', 'mcp.write', `${rawTool}: may change something`);
  }
  return j('caution', 'tool.unknown', `Unrecognised tool: ${rawTool}`);
}

export const mcpWords = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').split(/[_-]+/).filter(Boolean).map((w) => w.toLowerCase());

/**
 * ticket 1956: a serious word counts when it is a whole word (`delete_item`, `find_and_delete`). A word that only holds one (`get_posts`,
 * `list_payments`, `get_deployment`) counts for everything except a name that leads with a reading verb.
 */
function mcpSerious(name: string, words: readonly string[], verb: string | undefined): boolean {
  const serious = APPROVALS.mcpSeriousVerb;
  if (words.some((w) => new RegExp(`^${serious}$`, 'i').test(w))) return true;
  return !new RegExp(APPROVALS.mcpReadVerb, 'i').test(verb ?? '') && new RegExp(serious, 'i').test(name);
}

/** One line for the log and the card ("npm test", "Edit src/a.ts"). */
export function summarizeTool(tool: string, input: unknown): string {
  const i = isObj(input) ? input : {};
  const cmd = typeof i.command === 'string' ? i.command : undefined;
  const path = firstPaths(i)[0];
  // Ticket 1909: every caller writes this line down, so a password goes before the cut (a cut command no longer shows what reads it).
  const text = cmd !== undefined ? hideSecrets(cmd) : path ? `${tool} ${path}` : tool;
  return text.length > 160 ? text.slice(0, 157) + '…' : text;
}
