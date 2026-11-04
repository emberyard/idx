import { APPROVALS, type ApprovalLevel } from './config.js';
import { BYPASS_HELD, type HeldCategory } from './config-bypass.js';
import { judgeSegment, judgeTool, secretSend, splitCommand, type JudgeContext, type Judgement, type Segment } from './approvals.js';
import { isHelpOnly, splitSteps } from './command-steps.js';

/**
 * IDX-739: the ONE Bypass classifier. Pure: a tool request in, "held or allowed" out, for every chat CLI. Bypass runs everything
 * except what this holds (`BYPASS_HELD`): publishing and deploys, spending, secrets leaving the Mac, force-push to main, deletes
 * outside the project, admin rights and kill-by-name, edits to safeguards and shell start-up files, downloaded scripts.
 *
 * A shell line is read step by step (`;`, `&&`, `|`, new lines) and every step is checked, so one harmless serious step
 * (an ssh) never hides a held one (an npm publish) the way "the worst level wins" would. Wrappers are opened: `bash -c '…'`,
 * `eval`, `xargs`, `npx` / `pnpm dlx` / `npm exec`, `$( … )` and back-ticks. `NAME=value` set earlier in the same line is
 * substituted, so `D=/tmp/x; rm -rf "$D"` reads as a scratch delete.
 */
export interface BypassVerdict {
  held: boolean;
  /** Set when held. */
  category?: HeldCategory | undefined;
  /** The judge's rule and level for the request (or the held step), for the log and the card's colour. */
  ruleId: string;
  level: ApprovalLevel;
  /** Plain words: what it does. */
  reason: string;
  /** Learn key `<category>:<command head>` (lower-cased); set when held. */
  key?: string | undefined;
  /** "Stop asking for this in this project" may be offered for it. */
  learnable: boolean;
}

export interface BypassContext extends JudgeContext {
  /** Setting `approvalBypassAskSecrets` (default on): a secret sent off the Mac is held. */
  askSecrets?: boolean | undefined;
  /** Setting `approvalAlwaysAsk`: these judge rule ids are held in Bypass too. */
  alwaysAsk?: readonly string[] | undefined;
  /** Setting `approvalBypassHeld` (default `BYPASS_HELD.defaultHeld`): the kinds Bypass holds. Left out = every kind (the full table). */
  heldCategories?: readonly HeldCategory[] | undefined;
}

const C = BYPASS_HELD;
const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;
const base = (w: string): string => w.split('/').pop() ?? w;
const keyOf = (category: HeldCategory, head: string): string => `${category}:${head.replace(/\s+/g, ' ').trim().toLowerCase()}`.slice(0, C.keyMaxChars);

function held(category: HeldCategory, head: string, reason: string, j: Pick<Judgement, 'ruleId' | 'level'>): BypassVerdict {
  return { held: true, category, key: keyOf(category, head), reason, ruleId: j.ruleId, level: j.level === 'safe' ? 'caution' : j.level, learnable: C.categories[category].learnable };
}
const allowed = (j: Judgement): BypassVerdict => ({ held: false, ruleId: j.ruleId, level: j.level, reason: j.reason, learnable: false });

/** Entry point: judge one tool request of a chat in Bypass. A kind the person switched off (`heldCategories`) runs without a card. */
export function bypassVerdict(rawTool: string, rawInput: unknown, ctx: BypassContext): BypassVerdict {
  const v = verdictOf(rawTool, rawInput, ctx);
  if (!v.held || v.category === undefined || v.category === 'always-ask' || ctx.heldCategories === undefined || ctx.heldCategories.includes(v.category)) return v;
  return { held: false, ruleId: v.ruleId, level: v.level, reason: v.reason, learnable: false };
}

function verdictOf(rawTool: string, rawInput: unknown, ctx: BypassContext): BypassVerdict {
  const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput) ? rawInput as Record<string, unknown> : {};
  const tool = APPROVALS.toolAlias[rawTool] ?? rawTool;
  if (tool === 'Bash' && typeof input.command === 'string') return bashVerdict(input.command, ctx, 0);
  const j = judgeTool(rawTool, rawInput, ctx);
  if ((ctx.alwaysAsk ?? []).includes(j.ruleId)) return held('always-ask', j.ruleId, 'You asked to always be asked for this kind', j);
  const path = typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : typeof input.notebook_path === 'string' ? input.notebook_path : '';
  if (j.ruleId === 'write.safeguard' || j.ruleId === 'write.dotfile') return held('guardrail', `${tool} ${shortPath(path, ctx)}`, j.reason, j);
  if (j.ruleId === 'write.outside') return held('write-outside', `${tool} ${shortPath(path, ctx)}`, j.reason, j);
  if (j.ruleId === 'delete.outside') return held('delete-outside', `${tool} ${shortPath(path, ctx)}`, j.reason, j);
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(rawTool);
  if (mcp) {
    const words = mcp[2]!.toLowerCase().split(/[_-]+/);
    const server = mcp[1]!;
    const name = mcp[2]!;
    if (words.some((w) => C.mcpSpendWords.includes(w))) return held('spend', `mcp ${server} ${name}`, `${server}: ${name} can spend money or credits`, { ruleId: 'mcp.serious', level: 'serious' });
    if (words.some((w) => C.mcpPublishWords.includes(w))) return held('publish', `mcp ${server} ${name}`, `${server}: ${name} publishes or deploys`, { ruleId: 'mcp.serious', level: 'serious' });
    if (words.some((w) => C.mcpDeleteWords.includes(w))) return held('remote-delete', `mcp ${server} ${name}`, `${server}: ${name} deletes`, { ruleId: 'mcp.serious', level: 'serious' });
  }
  return allowed(j);
}

function shortPath(p: string, ctx: JudgeContext): string {
  return p.startsWith(ctx.home + '/') ? `~${p.slice(ctx.home.length)}` : p;
}

// ---- Bash ----

function bashVerdict(command: string, ctx: BypassContext, depth: number): BypassVerdict {
  const whole: Judgement = { level: 'caution', ruleId: 'bash.unknown', reason: 'A command' };
  if (depth > C.maxDepth) return allowed(whole);
  const { segments, pipeToShell } = splitCommand(command);
  if (pipeToShell) {
    return held('pipe-to-shell', 'download | sh', 'Downloads a script and runs it', { ruleId: 'pipe-to-shell', level: 'serious' });
  }
  const vars = new Map<string, string>([['HOME', ctx.home], ['PWD', ctx.cwd], ['TMPDIR', '/tmp']]);
  let worst: Judgement | null = null;
  const downloads = new Set<string>(); // files curl / wget wrote earlier in this line (IDX-741)
  for (const raw of segments) {
    const assigns = raw.words.every((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    if (assigns && raw.redirects.length === 0) {
      for (const w of raw.words) { const i = w.indexOf('='); const v = subst(w.slice(i + 1), vars); if (!/[$`]/.test(v)) vars.set(w.slice(0, i), v); }
      continue;
    }
    const seg: Segment = { words: raw.words.map((w) => subst(w, vars)), redirects: raw.redirects.map((w) => subst(w, vars)) };
    const ran = ranDownload(seg, downloads);
    if (ran) return held('pipe-to-shell', 'runs a downloaded script', `Runs a script just downloaded: ${ran}`, { ruleId: 'pipe-to-shell', level: 'serious' });
    const v = segmentVerdict(seg, ctx, depth);
    if (v.held) return v;
    noteDownloads(seg, downloads);
    const j = judgeSegment(seg, ctx);
    // A kill the policy rewrote (liveness check, or a pid) must not stay "changes system settings".
    const pick: Judgement = v.ruleId === 'kill.pid' || (v.ruleId === 'read.safe' && j.ruleId === 'system.settings')
      ? { level: v.level, ruleId: v.ruleId, reason: v.reason } : j;
    if (!worst || rank(pick.level) > rank(worst.level)) worst = pick;
  }
  // `$( … )` and back-ticks run too: each one is judged as a line of its own.
  for (const inner of substitutions(command)) {
    const v = bashVerdict(inner, ctx, depth + 1);
    if (v.held) return v;
  }
  return allowed(worst ?? { level: 'safe', ruleId: 'bash.noop', reason: 'Nothing to run' });
}

/** Interpreters that run a script file given as their first argument. */
const SCRIPT_RUNNERS = ['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'source', '.', 'python', 'python3', 'node', 'perl', 'ruby', 'deno', 'bun', 'osascript'];
const plainPath = (p: string): string => p.replace(/^(\.\/)+/, '');
const urlFile = (w: string): string => { const m = /^[a-z]+:\/\/[^/]+\/([^?#]*)/i.exec(w); return m ? (m[1]!.split('/').pop() ?? '') : ''; };

/** IDX-741: remember the files a `curl` / `wget` step writes (`-o f`, `--output f`, `-O`, `> f`, wget's default name). */
function noteDownloads(seg: Segment, downloads: Set<string>): void {
  const w = stripPrefixes(seg.words);
  const cmd = base(w[0] ?? '');
  if (cmd !== 'curl' && cmd !== 'wget') return;
  const rest = w.slice(1);
  let named = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const eq = /^--output(?:-document)?=(.+)$/.exec(a);
    if (eq) { downloads.add(plainPath(eq[1]!)); named = true; continue; }
    if (a === '--output' || a === '--output-document' || (/^-[A-Za-z]*o$/.test(a) && cmd === 'curl') || (/^-[A-Za-z]*O$/.test(a) && cmd === 'wget')) {
      const v = rest[i + 1];
      if (v !== undefined && v !== '-') downloads.add(plainPath(v));
      named = true; i++; continue;
    }
    if (/^-o.+/.test(a) && cmd === 'curl') { downloads.add(plainPath(a.slice(2))); named = true; continue; }
  }
  for (const r of seg.redirects) if (r !== '/dev/null' && !r.startsWith('&')) { downloads.add(plainPath(r)); named = true; }
  const remoteName = cmd === 'wget' ? !named : rest.some((a) => a === '-O' || a === '--remote-name' || /^-[A-Za-z]*O[A-Za-z]*$/.test(a));
  if (remoteName) for (const a of rest) { const f = urlFile(a); if (f) downloads.add(f); }
}

/** IDX-741: the downloaded file this step runs (`bash i.sh`, `./f`, `source f`, `python3 f.py`), or '' when it runs none. */
function ranDownload(seg: Segment, downloads: ReadonlySet<string>): string {
  if (downloads.size === 0) return '';
  const w = stripPrefixes(seg.words);
  if (w.length === 0) return '';
  const hit = (p: string | undefined): string => (p !== undefined && downloads.has(plainPath(p)) ? plainPath(p) : '');
  if (hit(w[0])) return hit(w[0]);
  if (!SCRIPT_RUNNERS.includes(base(w[0]!))) return '';
  const rest = w.slice(1);
  if (rest.some((a) => /^-[a-z]*[ce][a-z]*$/.test(a))) return ''; // inline code (bash -c) is judged as its own line
  return hit(positionals(rest)[0]);
}

/** IDX-741: a recursive delete (or `find … -delete`) whose target still holds a `$VAR` or back-tick IDX cannot resolve. */
function unresolvedDelete(cmd: string, rest: readonly string[]): string {
  const unresolved = (w: string): boolean => /[$`]/.test(w);
  if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'unlink') {
    const recursive = rest.some((w) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(w) || w === '--recursive');
    return recursive ? (positionals(rest).find(unresolved) ?? '') : '';
  }
  if (cmd === 'find' && rest.some((w) => w === '-delete' || ((w === '-exec' || w === '-execdir' || w === '-ok') && /^(rm|rmdir|unlink|shred)$/.test(base(rest[rest.indexOf(w) + 1] ?? ''))))) {
    const stop = rest.findIndex((w) => w.startsWith('-') || w === '(' || w === '!');
    return (stop < 0 ? rest : rest.slice(0, stop)).find(unresolved) ?? '';
  }
  return '';
}

const rank = (l: ApprovalLevel): number => (l === 'safe' ? 0 : l === 'caution' ? 1 : 2);

function subst(word: string, vars: ReadonlyMap<string, string>): string {
  return word.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a: string | undefined, b: string | undefined) => vars.get((a ?? b)!) ?? m);
}

/**
 * ticket 753: steps of a shell line that Bypass holds, each with the reason for that step.
 * The card pins these. `cwd` / `home` only matter for path rules; a kill does not use them.
 */
export function heldShellSteps(command: string, ctx: BypassContext): { text: string; reason: string }[] {
  const out: { text: string; reason: string }[] = [];
  for (const s of splitSteps(command)) {
    const v = bypassVerdict('Bash', { command: s.text }, ctx);
    if (v.held) out.push({ text: s.text, reason: v.reason });
  }
  return out;
}

const PID_TOKEN = /^(\d+|%\d+|\$[A-Za-z_][A-Za-z0-9_]*|\$\{[A-Za-z_][A-Za-z0-9_]*\}|"?\$[A-Za-z_][A-Za-z0-9_]*"?)$/;

/** Join words that a naive split broke inside `$( … )` or backticks (`$(cat` + `file)` → `$(cat file)`). */
function groupSubs(words: readonly string[]): string[] {
  const out: string[] = [];
  let buf = '';
  const open = (s: string): boolean => {
    let paren = 0;
    let tick = false;
    let quote: string | null = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (quote) { if (c === quote) quote = null; continue; }
      if (c === '\\') { i++; continue; }
      if (c === '\'' || c === '"') { quote = c; continue; }
      if (c === '`') { tick = !tick; continue; }
      if (tick) continue;
      if (c === '(') paren++;
      else if (c === ')') paren = Math.max(0, paren - 1);
    }
    return paren > 0 || tick;
  };
  for (const w of words) {
    buf = buf === '' ? w : `${buf} ${w}`;
    if (!open(buf)) { out.push(buf); buf = ''; }
  }
  if (buf !== '') out.push(buf);
  return out;
}

/** `$(cat FILE)`, `$(<FILE)` or `` `cat FILE` `` → FILE. A glob, a pipe or any other command is not a pid file. */
function pidFile(arg: string): string | null {
  const sub = /^\s*\$\(\s*([\s\S]*?)\s*\)\s*$/.exec(arg);
  const tick = /^\s*`\s*([\s\S]*?)\s*`\s*$/.exec(arg);
  const body = sub?.[1] ?? tick?.[1];
  if (body === undefined) return null;
  const cat = /^\s*cat\s+(\S+)\s*$/.exec(body);
  const redir = /^\s*<\s*(\S+)\s*$/.exec(body);
  const file = (cat?.[1] ?? redir?.[1])?.replace(/^["']|["']$/g, '');
  if (!file || /[*?[\s$`;&|<>]/.test(file)) return null;
  return file;
}

/** Signal 0 (`kill -0`, `kill -s 0`) checks that a pid exists and sends nothing. */
function killSignalZero(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (w === '-0' || w === '-s0' || w === '-n0' || w === '--signal=0' || w === '--signal=SIGZERO') return true;
    if ((w === '-s' || w === '-n' || w === '--signal') && (args[i + 1] === '0' || args[i + 1] === 'SIGZERO')) return true;
  }
  return false;
}

/** Drop the signal (`-9`, `-TERM`, `-s TERM`, `-l`). What remains names the processes. */
function killTargets(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!;
    if (w === '-s' || w === '-n' || w === '--signal') { i++; continue; }
    if (/^-\d+$/.test(w) || /^--signal=/.test(w) || /^-(SIG)?[A-Za-z][A-Za-z0-9]*$/.test(w) || w === '-l' || w === '-L') continue;
    if (/^(SIG)?[A-Z][A-Z0-9+]*$/.test(w)) continue;
    out.push(w);
  }
  return out;
}

/**
 * ticket 753: `kill -0 <anything>` is read-only. `kill` of a pid, `%n`, `$VAR`, or the id in a file
 * (`$(cat FILE)`, `$(<FILE)`, `` `cat FILE` ``) is a pid kill. `$(pgrep…)`, `$(pidof…)`, `$(ps … | grep …)`,
 * `%name` and globs stay held. `pkill` / `killall` are held by the caller.
 */
function killVerdict(rest: readonly string[], j: Judgement): BypassVerdict {
  const args = groupSubs(rest);
  if (killSignalZero(args)) return allowed({ level: 'safe', ruleId: 'read.safe', reason: 'Only checks whether a process is running' });
  const targets = killTargets(args);
  const files = targets.map(pidFile);
  if (targets.some((w, i) => /[*?[]/.test(w) || (files[i] === null && !PID_TOKEN.test(w)))) {
    return held('system', 'kill by name', 'Stops processes chosen by a pattern, not by id', j);
  }
  const file = files.find((f): f is string => f !== null);
  if (file) return allowed({ ...j, level: 'caution', ruleId: 'kill.pid', reason: `Stops a process by the id in ${file}` });
  return allowed({ ...j, level: 'caution', ruleId: 'kill.pid', reason: 'Stops a process by its id' });
}

/** The text inside each top-level `$( … )` and `` `…` `` (nesting followed by counting parentheses). */
export function substitutions(command: string): string[] {
  const out: string[] = [];
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote === "'") { if (c === "'") quote = null; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" && quote === null) { quote = "'"; continue; }
    if (c === '"') { quote = quote === '"' ? null : '"'; continue; }
    if (c === '`') { const end = command.indexOf('`', i + 1); if (end < 0) break; out.push(command.slice(i + 1, end)); i = end; continue; }
    if (c === '$' && command[i + 1] === '(' && command[i + 2] !== '(') {
      let n = 0; let j = i + 1;
      for (; j < command.length; j++) { if (command[j] === '(') n++; else if (command[j] === ')') { n--; if (n === 0) break; } }
      out.push(command.slice(i + 2, j));
      i = j;
    }
  }
  return out;
}

/** Leading `NAME=value`, `env`, `time`, `nohup`, `command`, `exec`, `nice`, `caffeinate` (and their flags) do not change what runs. */
function stripPrefixes(words: string[]): string[] {
  const w = [...words];
  while (w.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!)) w.shift();
  while (w.length > 0 && ['env', 'time', 'nohup', 'command', 'exec', 'nice', 'caffeinate', 'timeout', 'gtimeout'].includes(base(w[0]!))) {
    const was = base(w.shift()!);
    while (w.length > 0 && (isFlag(w[0]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]!))) w.shift();
    if ((was === 'timeout' || was === 'gtimeout') && w.length > 0 && /^\d/.test(w[0]!)) w.shift();
  }
  return w;
}

const positionals = (words: readonly string[], valueFlags: readonly string[] = []): string[] => {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (isFlag(w)) { if (valueFlags.includes(w)) i++; continue; }
    out.push(w);
  }
  return out;
};

function segmentVerdict(seg: Segment, ctx: BypassContext, depth: number): BypassVerdict {
  const words = stripPrefixes(seg.words);
  const j = judgeSegment(seg, ctx);
  const secret = secretSend({ words, redirects: seg.redirects }, ctx);
  if (secret && ctx.askSecrets !== false) return held('secret', `${base(words[0] ?? '')} ${secret.what}`, APPROVALS.copy.sendsSecret(secret.what, secret.to), { ruleId: 'secret.send', level: 'serious' });
  if ((ctx.alwaysAsk ?? []).includes(j.ruleId)) return held('always-ask', j.ruleId, 'You asked to always be asked for this kind', j);
  // A redirect into a safeguard or a start-up file (`echo x >> ~/.zshrc`) is held whatever the command is.
  for (const r of seg.redirects) {
    const rj = judgeSegment({ words: [], redirects: [r] }, ctx);
    if (rj.ruleId === 'write.safeguard' || rj.ruleId === 'write.dotfile') return held('guardrail', `write ${shortPath(r, ctx)}`, rj.reason, rj);
    if (rj.ruleId === 'write.outside') return held('write-outside', `write ${shortPath(r, ctx)}`, rj.reason, rj);
  }
  if (words.length === 0) return allowed(j);
  const cmd = base(words[0]!);
  const rest = words.slice(1);
  const pos = positionals(rest);

  // IDX-857: `<tool> --help` / `--version` (and -h / -V) only prints; never a spend, a secret or any other hold. (A redirect was checked above.)
  if (isHelpOnly(words)) return allowed({ level: 'safe', ruleId: 'help.flag', reason: `${cmd}: only prints help or the version` });

  // Wrappers: judge what they run.
  if ((C.shells as readonly string[]).includes(cmd)) {
    const ci = rest.findIndex((w) => /^-[a-z]*c[a-z]*$/.test(w));
    if (ci >= 0 && rest[ci + 1] !== undefined) return bashVerdict(rest[ci + 1]!, ctx, depth + 1);
  }
  if (cmd === 'eval' && rest.length > 0) return bashVerdict(rest.join(' '), ctx, depth + 1);
  if (cmd === 'xargs') {
    let i = 0;
    while (i < rest.length && isFlag(rest[i]!)) i += ['-n', '-I', '-P', '-L', '-s', '-d', '-E'].includes(rest[i]!) ? 2 : 1;
    if (i < rest.length) return segmentVerdict({ words: rest.slice(i), redirects: [] }, ctx, depth + 1);
  }
  const runner = runnerTarget(cmd, rest);
  if (runner) return segmentVerdict({ words: runner, redirects: [] }, ctx, depth + 1);

  if (cmd === 'git') { const g = gitVerdict(rest, j); if (g) return g; }
  if (['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'deno'].includes(cmd) && pos.includes('publish')) {
    return rest.includes('--dry-run') || rest.includes('-n') && cmd === 'cargo' ? allowed({ ...j, reason: `${cmd} publish --dry-run: only checks` })
      : held('publish', `${cmd} publish`, `${cmd} publish: publishes a package`, { ruleId: 'publish', level: 'serious' });
  }
  if (cmd === 'twine' && pos[0] === 'upload') return held('publish', 'twine upload', 'Uploads a Python package', { ruleId: 'publish', level: 'serious' });
  if ((cmd === 'docker' || cmd === 'podman') && (pos[0] === 'push' || (pos.includes('push') && pos[0] === 'image') || (pos[0] === 'buildx' && rest.includes('--push')))) {
    return held('publish', `${cmd} push`, `${cmd} push: publishes an image`, { ruleId: 'publish', level: 'serious' });
  }
  if (cmd === 'curl' || cmd === 'wget' || cmd === 'http' || cmd === 'https') {
    // ticket 838: an HTTP DELETE sent from this shell removes something in another service (the words are real arguments, never payload text).
    const m = rest.findIndex((w) => /^(-X|--request|--method)$/i.test(w) && /^DELETE$/i.test(rest[rest.indexOf(w) + 1] ?? ''));
    // IDX-859: the teardown of the person's own Daytona sandbox saves money: every URL on the line is that endpoint.
    const urls = rest.filter((w) => /^https?:\/\//i.test(w));
    const teardown = urls.length > 0 && urls.every((u) => (C.teardownUrls as readonly string[]).some((re) => new RegExp(re).test(u)));
    if (!teardown && (m >= 0 || rest.some((w) => /^(-XDELETE|--request=DELETE|--method=DELETE)$/i.test(w)))) return held('remote-delete', `${cmd} delete`, `${cmd} DELETE: deletes in another service`, { ruleId: 'publish', level: 'serious' });
  }
  if (cmd === 'gh') { const g = ghVerdict(rest, j); if (g) return g; }
  if ((C.deployClis as readonly string[]).includes(cmd)) {
    const sub = pos[0] ?? '';
    if (rest.some((w) => w === '--version' || w === '--help' || w === '-h') || (C.deployReadSubs as readonly string[]).includes(sub)) return allowed({ ...j, level: 'caution', reason: `${cmd} ${sub}`.trim() });
    const head = `${cmd} ${sub === '' && rest.includes('--prod') ? 'deploy --prod' : sub || 'deploy'}`;
    return held('publish', head, `${head}: deploys`, { ruleId: 'publish', level: 'serious' });
  }
  if (cmd === 'mail' || cmd === 'sendmail' || cmd === 'mutt') return held('publish', cmd, `${cmd} sends an email`, { ruleId: 'send', level: 'serious' });
  if (j.ruleId === 'cloud.spend' || j.ruleId === 'cloud.delete') return held('spend', cloudHead(words), j.reason, j);
  if (cmd === 'security') {
    return new RegExp(C.keychainChange).test(pos[0] ?? '') ? held('system', `security ${pos[0]}`, `security ${pos[0]}: changes the keychain`, { ruleId: 'keychain', level: 'serious' }) : allowed(j);
  }
  if (j.ruleId === 'sudo') return held('system', cmd, `${cmd}: runs with admin rights`, j);
  if (cmd === 'kill') return killVerdict(rest, j);
  if (cmd === 'pkill' || cmd === 'killall') return held('system', cmd, `${cmd}: stops every process whose name matches`, j);
  if (j.ruleId === 'system.settings') {
    const reads = C.systemReadSubs[cmd];
    if (reads && rest.length > 0 && reads.some((r) => rest[0] === r || rest[0]!.startsWith(r))) return allowed({ ...j, level: 'caution', reason: `${cmd} ${rest[0]}: only reads` });
    return held('system', cmd, j.reason.startsWith(cmd) ? j.reason : `${cmd}: changes system settings`, j);
  }
  if (j.ruleId === 'write.safeguard' || j.ruleId === 'write.dotfile') return held('guardrail', `${cmd} ${shortPath(pos.at(-1) ?? '', ctx)}`, j.reason, j);
  if (j.ruleId === 'write.outside') return held('write-outside', `${cmd} ${shortPath(pos.at(-1) ?? '', ctx)}`, j.reason, j);
  if (j.ruleId === 'delete.outside') return held('delete-outside', `${cmd} ${shortPath(pos.at(-1) ?? '', ctx)}`, j.reason, j);
  const unres = unresolvedDelete(cmd, rest);
  if (unres) return held('delete-outside', `${cmd} unresolved path`, `Deletes a path IDX can’t resolve: ${unres}`, { ruleId: 'delete.outside', level: 'serious' });
  if (cmd === 'find' && rest.some((w) => w === '-delete' || ((w === '-exec' || w === '-execdir' || w === '-ok') && /^(rm|rmdir|unlink|shred)$/.test(base(rest[rest.indexOf(w) + 1] ?? ''))))) {
    for (const p of pos.filter((w) => w.startsWith('/') || w.startsWith('~') || w.startsWith('.'))) {
      const z = judgeSegment({ words: ['rm', '-r', `${p.replace(/\/+$/, '')}/_`], redirects: [] }, ctx); // what is found below p, not p itself
      if (z.ruleId === 'delete.outside') return held('delete-outside', `find ${shortPath(p, ctx)} -delete`, `Deletes files found outside the project: ${p}`, z);
    }
  }
  if (j.ruleId === 'pipe-to-shell') return held('pipe-to-shell', 'download | sh', j.reason, j);
  if (j.ruleId === 'force-push') return held('force-push', 'git push --force', j.reason, j);
  if (j.ruleId === 'publish') return held('publish', `${cmd} ${pos[0] ?? ''}`, j.reason, j);
  return allowed(j);
}

function cloudHead(words: readonly string[]): string {
  return positionals(words).slice(0, 3).join(' ');
}

/** `npx X …`, `bunx X`, `pnpm dlx X`, `pnpm exec X`, `npm exec -- X`, `yarn dlx X`, `uvx X`: the words of X. */
function runnerTarget(cmd: string, rest: readonly string[]): string[] | null {
  let i: number;
  if (cmd === 'npx' || cmd === 'bunx' || cmd === 'uvx' || cmd === 'pnpx') i = 0;
  else if ((cmd === 'pnpm' || cmd === 'yarn' || cmd === 'bun') && ['dlx', 'exec', 'x'].includes(positionals(rest)[0] ?? '')) i = rest.indexOf(positionals(rest)[0]!) + 1;
  else if (cmd === 'npm' && (positionals(rest)[0] === 'exec' || positionals(rest)[0] === 'x')) i = rest.indexOf(positionals(rest)[0]!) + 1;
  else return null;
  while (i < rest.length && (isFlag(rest[i]!) || rest[i] === '--')) i += rest[i] === '-p' || rest[i] === '--package' ? 2 : 1;
  const out = rest.slice(i);
  return out.length > 0 ? [...out] : null;
}

function gitVerdict(rest: readonly string[], j: Judgement): BypassVerdict | null {
  let i = 0;
  while (i < rest.length && isFlag(rest[i]!)) i += (C.gitValueFlags as readonly string[]).includes(rest[i]!) ? 2 : 1;
  if (rest[i] !== 'push') return null;
  const args = rest.slice(i + 1);
  const short = (ch: string): boolean => args.some((w) => /^-[a-zA-Z]+$/.test(w) && w.includes(ch));
  const refs = positionals(args, C.gitPushValueFlags).slice(1);
  const force = args.some((w) => w === '--force' || w.startsWith('--force-with-lease') || w === '--force-if-includes' || w === '--mirror') || short('f') || refs.some((r) => r.startsWith('+'));
  const del = args.includes('--delete') || short('d') || refs.some((r) => r.startsWith(':'));
  if (!force && !del) return allowed({ ...j, ruleId: 'git.push', level: 'caution', reason: 'Sends commits to a remote' });
  const what = del && !force ? 'Deletes a branch on the remote' : 'Force-push overwrites history';
  const fj = { ruleId: 'force-push', level: 'serious' as ApprovalLevel };
  if (args.includes('--mirror') || args.includes('--all')) return held('force-push', `git push ${args.includes('--mirror') ? '--mirror' : '--all --force'}`, `${what} on every branch`, fj);
  if (refs.length === 0) return held('force-push', 'git push --force (current branch)', `${what}; no branch is named, so it may be main`, fj);
  for (const r of refs) {
    const dst = (r.includes(':') ? r.slice(r.indexOf(':') + 1) : r).replace(/^\+/, '').replace(/^refs\/heads\//, '');
    if (dst === '' || (C.protectedBranches as readonly string[]).includes(dst)) {
      return held('force-push', `git push ${del && !force ? '--delete' : '--force'} ${dst || r}`, `${what} on ${dst || r}`, fj);
    }
  }
  return allowed({ ...j, ruleId: 'force-push.branch', level: 'caution', reason: `${what} on a feature branch (${refs.join(', ')})` });
}

function ghVerdict(rest: readonly string[], j: Judgement): BypassVerdict | null {
  const pos = positionals(rest, C.ghValueFlags);
  const group = pos[0] ?? '';
  const action = pos[1] ?? '';
  if (group === 'api') {
    const m = rest.findIndex((w) => w === '-X' || w === '--method');
    const method = m >= 0 ? (rest[m + 1] ?? '').toUpperCase() : (rest.find((w) => /^(-X|--method=)/.test(w) && w.length > 2)?.replace(/^(-X|--method=)/, '') ?? '').toUpperCase();
    return method === 'DELETE' ? held('remote-delete', 'gh api -x delete', 'gh api DELETE: deletes on GitHub', { ruleId: 'publish', level: 'serious' })
      : allowed({ ...j, level: 'caution', ruleId: 'net.post', reason: 'gh api: calls GitHub' });
  }
  const rule = C.ghHeld[group];
  if (rule === undefined) return j.ruleId === 'publish' ? allowed({ ...j, level: 'caution', reason: `gh ${group} ${action}`.trim() }) : null;
  const isHeld = rule === '*' ? action !== '' && !(C.ghReadActions as readonly string[]).includes(action) && !rest.includes('--help') : rule.includes(action);
  if (!isHeld) return allowed({ ...j, level: 'caution', reason: `gh ${group} ${action}`.trim() });
  return held('publish', `gh ${group} ${action}`, `gh ${group} ${action}: ${group === 'release' ? 'publishes a release' : group === 'workflow' ? 'starts or changes a GitHub workflow' : 'changes a repository on GitHub'}`, { ruleId: 'publish', level: 'serious' });
}
