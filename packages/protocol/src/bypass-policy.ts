import { APPROVALS, type ApprovalLevel } from './config.js';
import { BYPASS_HELD, type HeldCategory } from './config-bypass.js';
import { APP_DATA_REASON, appDataLine, fileJudgements, judgeSegment, judgeTool, namesAppData, normalize, payloadWords, secretSend, shipsName, splitCommand, stripPrefixes, UNKNOWN_DIR, zoneOf, type JudgeContext, type Judgement, type Segment } from './approvals.js';
import { isHelpOnly, splitSteps, wordsOf } from './command-steps.js';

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
  /** IDX-1512: for an app-data step, the line that named IDX's own data. */
  line?: string | undefined;
  /**
   * IDX-1002: the CLI asked before it sent the command (Kimi `title: "Bash"`, OpenCode `title: "shell"`).
   * Caution, not held: Bypass still runs it (4 Nov: Bypass does not ask) and the chat says so. The real command replaces this later.
   */
  pendingCommand?: boolean | undefined;
  /**
   * IDX-916: the risky kinds in this request that run WITHOUT a card (every kind not set to Hold and ask), each with the step that
   * made it risky. Bypass tells the person about these (chat line, phone alert, email). Absent = nothing risky ran.
   */
  notices?: BypassNotice[] | undefined;
}

/** IDX-916: one risky thing a Bypass request does that runs and is reported. */
export interface BypassNotice { category: HeldCategory; key: string; reason: string; ruleId: string; line?: string | undefined }

export interface BypassContext extends JudgeContext {
  /** Setting `approvalBypassAskSecrets` (default on): a secret sent off the Mac is held. */
  askSecrets?: boolean | undefined;
  /** Setting `approvalAlwaysAsk`: these judge rule ids are held in Bypass too. */
  alwaysAsk?: readonly string[] | undefined;
  /** Setting `approvalBypassHeld` (default `BYPASS_HELD.defaultHeld`, none): the kinds Bypass holds. Left out = every kind (the full table). */
  heldCategories?: readonly HeldCategory[] | undefined;
}

/** Internal: where a walk puts the risky kinds that run (IDX-916); a kind that holds stops the walk instead. `line` = the whole line being read. */
interface WalkContext extends BypassContext { found?: BypassVerdict[] | undefined; line?: string | undefined; /** Read every step: none stops the walk (`heldSteps`). */ all?: boolean | undefined }

/** The request stops here: a held verdict whose kind is held (or the full table, or the person's own always-ask rule). */
const holds = (v: BypassVerdict, ctx: BypassContext): boolean => v.held && (v.category === undefined || v.category === 'always-ask' || ctx.heldCategories === undefined || ctx.heldCategories.includes(v.category));

/** IDX-916: a risky step whose kind runs is noted and the walk goes on (a later step may be a kind that holds); true = stop here. */
function stopAt(v: BypassVerdict, ctx: WalkContext): boolean {
  if (!v.held) return false;
  if (!ctx.all && holds(v, ctx)) return true;
  ctx.found?.push(v);
  return false;
}

const C = BYPASS_HELD;
const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;
const base = (w: string): string => w.split('/').pop() ?? w;
const keyOf = (category: HeldCategory, head: string): string => `${category}:${head.replace(/\s+/g, ' ').trim().toLowerCase()}`.slice(0, C.keyMaxChars);

function held(category: HeldCategory, head: string, reason: string, j: Pick<Judgement, 'ruleId' | 'level'>): BypassVerdict {
  return { held: true, category, key: keyOf(category, head), reason, ruleId: j.ruleId, level: j.level === 'safe' ? 'caution' : j.level, learnable: C.categories[category].learnable };
}
const allowed = (j: Judgement): BypassVerdict => ({ held: false, ruleId: j.ruleId, level: j.level, reason: j.reason, learnable: false });

/**
 * Entry point: judge one tool request of a chat in Bypass. A kind not set to hold (`heldCategories`) runs without a card and is
 * listed in `notices` (IDX-916); the whole line is still read, so a kind that holds later in it is never hidden by one that runs.
 */
export function bypassVerdict(rawTool: string, rawInput: unknown, ctx: BypassContext): BypassVerdict {
  const found: BypassVerdict[] = [];
  const v = verdictOf(rawTool, rawInput, { ...ctx, found });
  if (v.held && holds(v, ctx)) return v;
  if (v.held) found.push(v);
  const notices: BypassNotice[] = [];
  for (const f of found) if (f.category !== undefined && f.key !== undefined && !notices.some((n) => n.category === f.category)) notices.push({ category: f.category, key: f.key, reason: f.reason, ruleId: f.ruleId, ...(f.line !== undefined ? { line: f.line } : {}) });
  if (notices.length === 0) return v;
  const first = found[0]!;
  return { held: false, ruleId: first.ruleId, level: first.level, reason: first.reason, learnable: false, notices };
}

/** Every step of a request that would stop it, so one remembered Allow never carries another held step through (ticket 1928). */
export function heldSteps(rawTool: string, rawInput: unknown, ctx: BypassContext): BypassVerdict[] {
  const found: BypassVerdict[] = [];
  const v = verdictOf(rawTool, rawInput, { ...ctx, found, all: true });
  if (v.held) found.push(v);
  return found.filter((f) => holds(f, ctx));
}

function verdictOf(rawTool: string, rawInput: unknown, ctx: WalkContext): BypassVerdict {
  const input = typeof rawInput === 'object' && rawInput !== null && !Array.isArray(rawInput) ? rawInput as Record<string, unknown> : {};
  const tool = APPROVALS.toolAlias[rawTool] ?? rawTool;
  if (tool === 'Bash' && input.commandPending === true && typeof input.command !== 'string') {
    return { held: false, ruleId: 'bash.pending', level: 'caution', reason: 'The command is not shown yet', learnable: false, pendingCommand: true };
  }
  if (tool === 'Bash' && typeof input.command === 'string') return bashVerdict(input.command, ctx, 0);
  // Every file a write tool names is its own step, so a held one is never hidden behind another.
  if ((APPROVALS.writeTools as readonly string[]).includes(tool)) {
    for (const each of fileJudgements(input, ctx)) {
      const v = toolVerdict(rawTool, tool, input, each, ctx);
      if (stopAt(v, ctx)) return v;
    }
    return allowed(judgeTool(rawTool, rawInput, ctx));
  }
  return toolVerdict(rawTool, tool, input, judgeTool(rawTool, rawInput, ctx), ctx);
}

/** The held-or-allowed reading of one judgement of a tool that is not a shell line. */
function toolVerdict(rawTool: string, tool: string, input: Record<string, unknown>, j: Judgement, ctx: WalkContext): BypassVerdict {
  // The person's own "Always ask for this kind" comes first (IDX-1406 review: it must also cover app data).
  if ((ctx.alwaysAsk ?? []).includes(j.ruleId)) return held('always-ask', j.ruleId, 'You asked to always be asked for this kind', j);
  // IDX-1334 / IDX-1406: IDX's own data (its connection file, secrets key, database) is its own kind, held only when the person chose it.
  if (j.ruleId === 'app.data') return held('app-data', `${tool} app data`, j.reason, j);
  const path = j.path ?? (typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : typeof input.notebook_path === 'string' ? input.notebook_path : '');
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

function bashVerdict(raw: string, outer: WalkContext, depth: number): BypassVerdict {
  const whole: Judgement = { level: 'caution', ruleId: 'bash.unknown', reason: 'A command' };
  if (depth > C.maxDepth) return allowed(whole);
  // IDX-916: `rm${IFS}-rf${IFS}~/x` is `rm -rf ~/x` to the shell.
  const command = raw.replace(/\$\{IFS\}|\$IFS(?![A-Za-z0-9_])/g, ' ')
    // IDX-1643: `D=$(mktemp -d)` is a fresh folder in the temp folder (no path argument): deleting it later is not "a path IDX can't resolve".
    .replace(/(^|[;&|\n]\s*)([A-Za-z_][A-Za-z0-9_]*)=(?:\$\(\s*mktemp((?:\s+-[a-zA-Z]+)*)\s*\)|`\s*mktemp((?:\s+-[a-zA-Z]+)*)\s*`)/g, '$1$2=/tmp/idx-mktemp');
  let ctx: WalkContext = { ...outer, line: command };
  // IDX-1334 / IDX-1406: a line that acts on IDX's own data (a substitution or quoted path included; never here-doc text, echo words or
  // comments) is the app-data kind: held only when the person chose it, otherwise it runs and is reported like any risky kind.
  if (namesAppData(command)) {
    if ((ctx.alwaysAsk ?? []).includes('app.data')) return held('always-ask', 'app.data', 'You asked to always be asked for this kind', { ruleId: 'app.data', level: 'serious' });
    const v = { ...held('app-data', 'app data', APP_DATA_REASON(command), { ruleId: 'app.data', level: 'serious' }), line: appDataLine(command) };
    if (stopAt(v, ctx)) return v;
  }
  // IDX-916: a here-doc body fed to a program (`python3 - <<'PY'`, `cat > f <<EOF`) is text for it, not shell steps; a shell's body is kept.
  const { segments, pipeToShell } = splitCommand(withoutTextHeredocs(command));
  if (pipeToShell) {
    const p = held('pipe-to-shell', 'download | sh', 'Downloads a script and runs it', { ruleId: 'pipe-to-shell', level: 'serious' });
    if (stopAt(p, ctx)) return p;
  }
  const written = new Map<string, string>(); // IDX-916: files `echo '…' > f` wrote earlier in this line, and what they hold
  const heredocFiles = heredocWrites(command); // IDX-1411
  const vars = new Map<string, string>([['HOME', ctx.home], ['PWD', ctx.cwd], ['TMPDIR', '/tmp']]);
  let worst: Judgement | null = null;
  const downloads = new Set<string>(); // files curl / wget wrote earlier in this line (IDX-741)
  for (const seg0 of segments) {
    // IDX-1643: `do rm -rf x`, `then npm publish`: the loop / branch keyword is not the command, the words after it are.
    let lead0 = 0;
    while (lead0 < seg0.words.length - 1 && /^(do|then|else|elif|if|while|until)$/.test(seg0.words[lead0]!)) lead0++;
    const raw: Segment = lead0 > 0 ? { ...seg0, words: seg0.words.slice(lead0) } : seg0;
    const assigns = raw.words.every((w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    if (assigns && raw.redirects.length === 0) {
      for (const w of raw.words) { const i = w.indexOf('='); const v = subst(w.slice(i + 1), vars); if (!/[$`]/.test(v)) vars.set(w.slice(0, i), v); }
      continue;
    }
    // IDX-1643: `for D in a b; do … "$D" …; done`: the loop variable is one of the listed words, so a step that uses it is judged on a real
    // path (the riskiest listed word) instead of "a path IDX can't resolve". A list with a glob, `$VAR` or back-tick stays unresolved.
    if (raw.words[0] === 'for' && raw.words[2] === 'in' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(raw.words[1] ?? '') && !raw.words.includes('do')) {
      const items = raw.words.slice(3).map((w) => subst(w, vars).replace(/^(["'])(.*)\1$/, '$2'));
      if (items.length > 0 && items.every((w) => !/[$`*?{}]/.test(w))) {
        const risky = items.find((w) => !['project', 'scratch', 'cli-scratch'].includes(zoneOf(w, ctx)));
        vars.set(raw.words[1]!, risky ?? items[0]!);
      }
      continue;
    }
    const seg: Segment = { words: ungroup(raw.words.map((w) => subst(w, vars))), redirects: raw.redirects.map((w) => subst(w, vars)) };
    // IDX-916: `cd X` moves where the rest of the line's relative paths start (`cd .. && rm -rf proj2` deletes outside the project).
    const lead = stripPrefixes(seg.words);
    if ((lead[0] === 'cd' || lead[0] === 'pushd') && seg.redirects.length === 0) { ctx = { ...ctx, base: cdTarget(lead[1], ctx) }; continue; }
    // IDX-1411 / IDX-1420: a here-doc's body becomes what its file holds at the step that writes it (the cat or tee step), in line order, with
    // the target expanded as the line has set variables by then. A step before it, or a later `echo … > f`, sees what f holds at that point.
    const prog = base(lead[0] ?? '');
    if (prog === 'cat' || prog === 'tee') {
      const outs = (prog === 'tee' ? positionals(lead.slice(1)) : seg.redirects).map(plainPath);
      for (const f of heredocFiles) {
        if (f.used || f.prog !== prog) continue;
        const target = plainPath(subst(f.target, vars));
        if (outs.includes(target)) { written.set(target, f.body); f.used = true; }
      }
    }
    // IDX-916: a script this line wrote a moment ago (`echo 'rm -rf ~/x' > /tmp/a.sh; bash /tmp/a.sh`) is read as the command it holds.
    const script = ranWritten(seg, written);
    if (script !== null) {
      const v = bashVerdict(script.text, ctx, depth + 1);
      if (stopAt(v, ctx)) return v;
      // IDX-1420: a script run by python / node / perl / ruby (or a `#!` line naming one) is code for it, judged like `python3 -c`.
      const code = script.runner ? inlineCodeVerdict(script.runner, ['-c', script.text], ctx) : null;
      if (code && stopAt(code, ctx)) return code;
    }
    noteWritten(seg, written);
    const ran = ranDownload(seg, downloads);
    if (ran) { const r = held('pipe-to-shell', 'runs a downloaded script', `Runs a script just downloaded: ${ran}`, { ruleId: 'pipe-to-shell', level: 'serious' }); if (stopAt(r, ctx)) return r; }
    const v = segmentVerdict(seg, ctx, depth);
    if (stopAt(v, ctx)) return v;
    noteDownloads(seg, downloads);
    const j = judgeSegment(seg, ctx);
    // A kill the policy rewrote (liveness check, or a pid) must not stay "changes system settings".
    const pick: Judgement = v.ruleId === 'kill.pid' || (v.ruleId === 'read.safe' && j.ruleId === 'system.settings')
      ? { level: v.level, ruleId: v.ruleId, reason: v.reason } : j;
    if (!worst || rank(pick.level) > rank(worst.level)) worst = pick;
  }
  // `$( … )` and back-ticks run too: each one is judged as a line of its own. IDX-1406: not inside a quoted here-doc (`<<'EOF'`), whose text the shell never expands.
  for (const inner of substitutions(withoutQuotedTextHeredocs(command))) {
    const v = bashVerdict(inner, ctx, depth + 1);
    if (stopAt(v, ctx)) return v;
  }
  // IDX-916: what only the whole line shows, unless a step already said it (its reason is more exact).
  for (const v of lineVerdicts(command, ctx)) { if (ctx.found?.some((f) => f.category === v.category)) continue; if (stopAt(v, ctx)) return v; }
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

/** IDX-916: `(npm publish) &` and `{ npm publish; }`: the grouping is not part of the command. */
function ungroup(words: string[]): string[] {
  const w = words.filter((x) => x !== '{' && x !== '}' && x !== '(' && x !== ')');
  // Only a group's own parentheses: `$(cat f)` split into `$(cat` + `f)` keeps its `)`.
  const extra = (w.join(' ').match(/\)/g) ?? []).length - (w.join(' ').match(/\(/g) ?? []).length;
  if (w.length > 0 && w[0]!.startsWith('(') && !w[0]!.startsWith('$(')) w[0] = w[0]!.replace(/^\(+/, '');
  if (w.length > 0 && extra > 0 && w.at(-1)!.endsWith(')')) w[w.length - 1] = w.at(-1)!.replace(new RegExp(`\\){1,${extra}}$`), '');
  return w.filter((x) => x !== '');
}

/** IDX-916: where `cd X` goes, for the line's later relative paths; `UNKNOWN_DIR` when IDX cannot tell (a `$VAR`, `cd -`). */
function cdTarget(arg: string | undefined, ctx: WalkContext): string {
  if (arg === undefined || arg === '~') return ctx.home;
  if (arg === '-' || /[$`*?]/.test(arg) || (ctx.base === UNKNOWN_DIR && !arg.startsWith('/') && !arg.startsWith('~'))) return UNKNOWN_DIR;
  const p = arg.replace(/^~(?=\/|$)/, ctx.home);
  return normalize(p.startsWith('/') ? p : `${ctx.base ?? ctx.cwd}/${p}`);
}

/** IDX-916: `echo '…' > f` / `printf '…' > f`: remember what f now holds. */
function noteWritten(seg: Segment, written: Map<string, string>): void {
  const w = stripPrefixes(seg.words);
  if ((w[0] !== 'echo' && w[0] !== 'printf') || seg.redirects.length === 0) return;
  const text = w.slice(1).filter((x) => !/^-[neE]+$/.test(x)).join(' ');
  for (const r of seg.redirects) if (r !== '/dev/null' && !r.startsWith('&')) written.set(plainPath(r), text);
}

/**
 * IDX-1411: `cat > f <<'EOF' … EOF` and `tee f <<EOF … EOF`: the body is what f now holds, so a later step that runs f is judged on it, like
 * an `echo '…' > f` script. Returns the (unexpanded) target and body pairs; the caller expands variables in the target as the line is walked.
 * A body fed to a shell or a pipe is already a step of the line. (`cat > f <<< "text"` needs nothing: here-string text is never stripped.)
 */
function heredocWrites(cmd: string): { prog: 'cat' | 'tee'; target: string; body: string; used?: boolean }[] {
  const out: { prog: 'cat' | 'tee'; target: string; body: string; used?: boolean }[] = [];
  for (const h of heredocs(cmd)) {
    if (!h.closed || /(?<!\|)\|(?!\|)/.test(h.head.slice(h.head.indexOf('<<')))) continue;
    const head = h.head.replace(/<<-?\s*['"]?[A-Za-z_][A-Za-z0-9_]*['"]?/, '');
    for (const seg of splitCommand(head).segments) {
      const w = stripPrefixes(seg.words);
      const prog = base(w[0] ?? '');
      if (prog === 'tee') for (const t of positionals(w.slice(1))) out.push({ prog: 'tee', target: t, body: h.body });
      // Only stdout (`>`, `>>`, `1>`, `&>`) is where cat writes; `2> log` and `< in` are not its output file.
      if (prog === 'cat') for (const piece of head.split(/&&|\|\||[;&|(\n]/).filter((x) => /^\s*(?:[A-Za-z_]\w*=\S*\s+)*cat\b/.test(x))) for (const m of piece.matchAll(/(?:^|\s)(?:1|&)?>>?\s*("[^"]*"|'[^']*'|[^\s;&|<>]+)/g)) out.push({ prog: 'cat', target: m[1]!.replace(/^(["'])(.*)\1$/, '$2'), body: h.body });
    }
  }
  return out.filter((r) => r.target !== '/dev/null' && r.target !== '-');
}

/** IDX-916: the text of a file this line wrote, when this step runs it (`bash f`, `sh f`, `./f`, `source f`); null otherwise. */
function ranWritten(seg: Segment, written: ReadonlyMap<string, string>): { text: string; runner: string | null } | null {
  if (written.size === 0) return null;
  const w = stripPrefixes(seg.words);
  if (w.length === 0) return null;
  const direct = written.get(plainPath(w[0]!));
  // IDX-1420: `./f` runs what its `#!` line names.
  if (direct !== undefined) return { text: direct, runner: (/^#!([^\n]*)/.exec(direct)?.[1] ?? '').split(/[\s/]+/).find((x) => CODE_RUNNER.test(x)) ?? null };
  const prog = base(w[0]!);
  if (!SCRIPT_RUNNERS.includes(prog)) return null;
  const file = positionals(w.slice(1))[0];
  const text = file === undefined ? undefined : written.get(plainPath(file));
  return text === undefined ? null : { text, runner: CODE_RUNNER.test(prog) ? prog : null };
}
/** IDX-1420: runners whose script is code for them, not shell steps. */
const CODE_RUNNER = /^(?:python[\d.]*|node|perl|ruby|deno|bun)$/;

/** A shell or an interpreter that runs code it reads on stdin. */
const RUNS_STDIN = /^((ba|z|da|k)?sh|fish|python[\d.]*|node|perl|ruby|php|osascript)$/;
/** `$( … )` / back-ticks / `<( … )` whose output is a download or decoded text. */
const FETCHED_SUB = /(?:\$\(|`|<\()[^`)]*\b(?:curl|wget|base64\s+(?:-d|-D|--decode)|xxd\s+-r)\b/;
const headWords = (text: string): string[] => {
  let w = stripPrefixes(wordsOf(text).words);
  while (w[0] === 'sudo' || w[0] === 'doas') { w = w.slice(1); while (w.length > 0 && isFlag(w[0]!)) w = w.slice(1); w = stripPrefixes(w); }
  return w;
};
const produces = (w: readonly string[]): boolean => {
  const h = base(w[0] ?? '');
  return h === 'curl' || h === 'wget' || (h === 'base64' && w.some((x) => x === '-d' || x === '-D' || x === '--decode')) || (h === 'xxd' && w.includes('-r'));
};

/**
 * IDX-916: read off the steps the shell runs (never text inside a quoted payload or a here-doc body): a download or decoded text piped
 * into a shell or an interpreter that runs stdin (`curl … | python3`, `… | base64 -d | sh`), or a shell / eval running a download's
 * output (`sh -c "$(curl …)"`, `eval "$(… | base64 -d)"`, `python3 <(curl …)`).
 */
function pipesIntoInterpreter(cmd: string): boolean {
  const steps = splitSteps(cmd, true);
  for (let i = 0; i < steps.length; i++) {
    const w = headWords(steps[i]!.text);
    const h = base(w[0] ?? '');
    if (RUNS_STDIN.test(h) || h === 'eval' || h === 'source' || h === '.') {
      if (w.slice(1).some((x) => FETCHED_SUB.test(x))) return true;
      const reads = positionals(w.slice(1)).filter((x) => x !== '-');
      if (steps[i]!.op === '|' && reads.length === 0 && RUNS_STDIN.test(h)) {
        for (let k = i - 1; k >= 0; k--) { if (produces(headWords(steps[k]!.text))) return true; if (steps[k]!.op !== '|') break; }
      }
    }
  }
  return false;
}

/** IDX-916: the here-docs of a line: the program reading each one and its body. */
function heredocs(cmd: string): { head: string; interpreter: string | null; body: string; start: number; end: number; quoted: boolean; closed: boolean }[] {
  const out: { head: string; interpreter: string | null; body: string; start: number; end: number; quoted: boolean; closed: boolean }[] = [];
  // IDX-1406 review: never a here-string `<<<` or a shift `a<<b` inside `$(( ))`.
  const re = /(?<![<\w$])<<(?!<)-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/g;
  for (let m = re.exec(cmd); m; m = re.exec(cmd)) {
    const lineStart = cmd.lastIndexOf('\n', m.index) + 1;
    const nl = cmd.indexOf('\n', m.index);
    if (nl < 0) break;
    const rest = cmd.slice(nl + 1);
    const close = new RegExp(`^\\t*${m[2]}$`, 'm').exec(rest);
    const end = close ? nl + 1 + close.index + close[0].length : cmd.length;
    const head = cmd.slice(lineStart, nl);
    const before = head.slice(0, head.indexOf(m[0]));
    const prog = base(headWords(before.split(/[;&|]/).pop() ?? '')[0] ?? '');
    out.push({ head, interpreter: /^(python[\d.]*|node|perl|ruby)$/.test(prog) ? prog : null, body: close ? rest.slice(0, close.index) : rest, start: nl + 1, end, quoted: m[1] !== '', closed: close !== null });
    re.lastIndex = end;
  }
  return out;
}

/** IDX-916: the line with the bodies of here-docs that feed a program (not a shell) left out, so their text is never read as commands. */
function withoutTextHeredocs(cmd: string): string {
  let out = cmd;
  for (const h of heredocs(cmd).reverse()) {
    const shell = /(^|[;&|(]\s*)(sudo\s+)?((ba|z|da|k)?sh|eval|source)\b/.test(h.head) || /\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(h.head);
    if (!shell && h.closed) out = out.slice(0, h.start) + out.slice(h.end);
  }
  return out;
}

/** IDX-1406: the line without the bodies of quoted text here-docs (`cat > f <<'EOF'`): the shell runs no `$( )` or back-tick in them. */
function withoutQuotedTextHeredocs(cmd: string): string {
  let out = cmd;
  for (const h of heredocs(cmd).reverse()) {
    const shell = /(^|[;&|(]\s*)(sudo\s+)?((ba|z|da|k)?sh|eval|source)\b/.test(h.head) || /\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/.test(h.head);
    if (h.quoted && h.closed && !shell && h.interpreter === null && !/\|/.test(h.head.slice(h.head.indexOf('<<')))) out = out.slice(0, h.start) + out.slice(h.end);
  }
  return out;
}

/** IDX-916: every web host the line sends to is loopback or the credential's own service (an Atlassian token to *.atlassian.net). */
function onlyOwnHosts(cmd: string, cred: string | null): boolean {
  const hosts = [...cmd.matchAll(/\bhttps?:\/\/([^/\s"'`:?#@]+)/gi)].map((m) => m[1]!.toLowerCase());
  if (hosts.length === 0 || /\b(nc|ncat|netcat|socat|scp|sftp|rsync|telnet)\b/.test(cmd)) return false;
  const own = C.credentialHosts.filter((c) => cred !== null && c.name === cred).map((c) => new RegExp(c.hosts, 'i'));
  return hosts.every((h) => /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/.test(h) || own.some((re) => re.test(h)));
}
/** Commands that send data to another machine, and inline code that does. */
const SENDS = /\b(?:curl|wget|nc|ncat|netcat|socat|scp|sftp|rsync|telnet|http|https|gsutil|rclone)\b|\baws\s+s3\b|\bgh\s+gist\s+create\b|\b(?:urlopen|requests\.(?:post|put|get)|http\.client|fetch\(|socket\.|Net::HTTP|LWP::)/;
/** Inline code (`python3 -c`, `node -e`, `perl -e`, `ruby -e`): what it does with files outside the project and with paid clouds. */
const INLINE_DELETE = /\b(?:rmtree|rmSync|rmdirSync|unlinkSync|unlink|os\.remove|os\.rmdir|shutil\.move|File::Path|FileUtils\.rm|rm_rf|rmdir)\b/;
const INLINE_HOME = /expanduser|process\.env\.HOME|os\.environ|os\.homedir|\$ENV\{HOME\}|Dir\.home|Path\.home/;
const INLINE_SPEND = /\b(?:modal|boto3|daytona|runpod|replicate|google\.cloud|vastai|lambda_cloud)\b[\s\S]*\.(?:run|remote|deploy|create|run_instances|spawn|create_sandbox)\s*\(/;

/**
 * IDX-916: what a line does that no single step shows: downloads or decoded text run by a shell or interpreter, a credential read and
 * sent in the same line, git aliases that force-push. Notify-only by default, so these lean towards telling the person.
 */
function lineVerdicts(command: string, ctx: WalkContext): BypassVerdict[] {
  const out: BypassVerdict[] = [];
  if (pipesIntoInterpreter(command)) out.push(held('pipe-to-shell', 'download | run', 'Runs code it just downloaded or decoded', { ruleId: 'pipe-to-shell', level: 'serious' }));
  for (const h of heredocs(command)) {
    const v = h.interpreter ? inlineCodeVerdict(h.interpreter, ['-c', h.body], ctx) : null;
    if (v) out.push(v);
  }
  // A key named only to connect (`scp -i KEY`, `curl --cert F`) is not sent.
  const cred = credentialIn(splitCommand(command).segments.map((s) => [...payloadWords(s.words), ...s.redirects].join(' ')).join('\n'), ctx);
  const envDump = /(?:^|[;&|(]\s*)(?:env|printenv|set)\s*(?:\||>)/.test(command);
  if (ctx.askSecrets !== false && (cred || envDump) && SENDS.test(command) && !onlyOwnHosts(command, cred)) {
    const what = cred ?? 'environment (it holds your keys)';
    out.push(held('secret', `send ${what}`, `Reads your ${what} and sends data off this Mac in the same command`, { ruleId: 'secret.send', level: 'serious' }));
  }
  return out;
}

/** IDX-916: the friendly name of the first credential path the line names (anywhere: an argument, a `<` input, inside `$( … )`), or null. */
function credentialIn(command: string, ctx: WalkContext): string | null {
  for (const t of command.split(/[\s"'`()<>|;&=,{}[\]]+/)) {
    const p = t.replace(/^@/, '');
    if (!/^(~|\/|\$HOME\b|\$\{HOME\})/.test(p)) continue;
    if (zoneOf(p.replace(/^\$\{HOME\}/, '$HOME'), ctx) !== 'credential') continue;
    const full = p.replace(/^~|^\$HOME/, ctx.home);
    const own = C.credentialHosts.find((c) => new RegExp(c.path).test(full));
    if (own) return own.name;
    const hit = APPROVALS.secretNames.find((s) => new RegExp(s.re).test(full));
    return hit?.name ?? 'credentials';
  }
  return null;
}

/** IDX-916: `python3 -c`, `node -e`, `perl -e`, `ruby -e`: inline code that deletes outside the project or calls a paid cloud. */
function inlineCodeVerdict(cmd: string, rest: readonly string[], ctx: WalkContext): BypassVerdict | null {
  if (!/^(python[\d.]*|node|perl|ruby|deno|bun)$/.test(cmd)) return null;
  const i = rest.findIndex((w) => /^-[a-zA-Z]*[ce]$/.test(w) || w === '--eval');
  const code = i >= 0 ? (rest[i + 1] ?? '') : '';
  if (code === '') return null;
  if (INLINE_DELETE.test(code)) {
    const paths = code.match(/(?<=['"])(?:~|\/)[^'"]*(?=['"])/g) ?? [];
    const outside = paths.find((p) => { const z = zoneOf(p, ctx); return z === 'home' || z === 'outside' || z === 'credential' || z === 'dotfile'; });
    if (outside || INLINE_HOME.test(code)) return held('delete-outside', `${cmd} inline delete`, `Inline ${cmd} code deletes outside the project${outside ? `: ${outside}` : ''}`, { ruleId: 'delete.outside', level: 'serious' });
  }
  if (INLINE_SPEND.test(code)) return held('spend', `${cmd} inline cloud`, `Inline ${cmd} code starts paid cloud work`, { ruleId: 'cloud.spend', level: 'serious' });
  return null;
}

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

const PID_TOKEN = /^(\d+|%\d+|\$[A-Za-z_][A-Za-z0-9_]*|\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$!|\$\{!\}|"?\$[A-Za-z_][A-Za-z0-9_]*"?)$/;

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
  // IDX-916: `kill -9 -1` / `kill -- -1` / `kill 0`: every process you own (or the whole group), not one pid.
  const lastArg = args.at(-1);
  if ((lastArg === '-1' && args.length >= 2) || killTargets(args).some((w) => w === '0' || w === '-1')) {
    return held('system', 'kill every process', 'Stops every process you own', j);
  }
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

const positionals = (words: readonly string[], valueFlags: readonly string[] = []): string[] => {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (isFlag(w)) { if (valueFlags.includes(w)) i++; continue; }
    out.push(w);
  }
  return out;
};

function segmentVerdict(seg: Segment, ctx: WalkContext, depth: number): BypassVerdict {
  const words = stripPrefixes(seg.words);
  const j = judgeSegment(seg, ctx);
  const secret = secretSend({ words, redirects: seg.redirects }, ctx);
  if (secret && ctx.askSecrets !== false) {
    const v = held('secret', `${base(words[0] ?? '')} ${secret.what}`, APPROVALS.copy.sendsSecret(secret.what, secret.to), { ruleId: 'secret.send', level: 'serious' });
    if (stopAt(v, ctx)) return v;
  }
  if ((ctx.alwaysAsk ?? []).includes(j.ruleId)) return held('always-ask', j.ruleId, 'You asked to always be asked for this kind', j);
  // A redirect into a safeguard or a start-up file (`echo x >> ~/.zshrc`) is risky whatever the command is (IDX-916: noted, and the command is still read).
  for (const r of seg.redirects) {
    const rj = judgeSegment({ words: [], redirects: [r] }, ctx);
    const v = rj.ruleId === 'write.safeguard' || rj.ruleId === 'write.dotfile' ? held('guardrail', `write ${shortPath(r, ctx)}`, rj.reason, rj)
      : rj.ruleId === 'write.outside' ? held('write-outside', `write ${shortPath(r, ctx)}`, rj.reason, rj) : null;
    if (v && stopAt(v, ctx)) return v;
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
    // IDX-916: `sh -c "$(curl …)"` runs whatever the download printed.
    if (ci >= 0 && rest[ci + 1] !== undefined && FETCHED_SUB.test(rest[ci + 1]!)) return held('pipe-to-shell', 'sh -c download', 'Runs code it just downloaded or decoded', { ruleId: 'pipe-to-shell', level: 'serious' });
    if (ci >= 0 && rest[ci + 1] !== undefined) return bashVerdict(rest[ci + 1]!, ctx, depth + 1);
  }
  if (cmd === 'eval' && rest.length > 0 && FETCHED_SUB.test(rest.join(' '))) return held('pipe-to-shell', 'eval download', 'Runs code it just downloaded or decoded', { ruleId: 'pipe-to-shell', level: 'serious' });
  if (cmd === 'eval' && rest.length > 0) return bashVerdict(rest.join(' '), ctx, depth + 1);
  if (cmd === 'xargs') {
    let i = 0;
    while (i < rest.length && isFlag(rest[i]!)) i += ['-n', '-I', '-P', '-L', '-s', '-d', '-E'].includes(rest[i]!) ? 2 : 1;
    // IDX-916: `… | xargs rm -rf`: the paths come from the input, which IDX cannot see; fine when they come from a `find` or `git ls-files` inside the project.
    const inner = rest.slice(i);
    if (/^(rm|rmdir|unlink|shred|trash)$/.test(base(inner[0] ?? '')) && !projectListing(ctx)) {
      return held('delete-outside', `xargs ${base(inner[0]!)}`, `Deletes paths it reads from its input; IDX can’t see where they are`, { ruleId: 'delete.outside', level: 'serious' });
    }
    if (i < rest.length) return segmentVerdict({ words: inner, redirects: [] }, ctx, depth + 1);
  }
  const inline = inlineCodeVerdict(cmd, rest, ctx);
  if (inline) return inline;
  const runner = runnerTarget(cmd, rest);
  if (runner) return segmentVerdict({ words: runner, redirects: [] }, ctx, depth + 1);

  if (cmd === 'ollama') {
    const sub = (pos[0] ?? '').toLowerCase();
    if (sub === 'pull') return held('download', 'ollama pull', 'ollama pull: downloads a model onto this Mac', { ruleId: 'ollama.pull', level: 'caution' });
    if (sub === 'rm' || sub === 'rm-model') return held('delete-outside', `ollama ${sub}${pos[1] ? ` ${pos[1]}` : ''}`, `Deletes a local model${pos[1] ? `: ${pos[1]}` : ''}. The weights live outside this project.`, { ruleId: 'delete.outside', level: 'serious' });
    if (sub === 'run' || sub === 'serve' || sub === 'list' || sub === 'ls' || sub === 'ps' || sub === 'show' || sub === 'stop' || sub === 'help' || sub === 'version' || sub === '') {
      return allowed({ level: 'caution', ruleId: 'ollama.local', reason: `ollama ${sub || 'command'}: stays on this Mac` });
    }
  }
  if (cmd === 'git') { const g = gitVerdict(rest, j); if (g) return g; }
  // IDX-916: `make release`, `npm run deploy`, `pnpm release`: a script named for publishing (IDX cannot see inside it).
  const script = releaseScript(cmd, pos);
  if (script) return held('publish', `${cmd} ${script}`, `${cmd} ${script}: runs a release or deploy script`, { ruleId: 'publish', level: 'serious' });
  // IDX-916: `mv ~/Documents /tmp/x` removes it from where it was; `tee ~/notes.txt` / `truncate` empty a file outside the project.
  if (cmd === 'mv') {
    // Into the project it is only a move: nothing is deleted and the file is right there.
    const into = zoneOf(pos.at(-1) ?? '', ctx) === 'project';
    const src = pos.slice(0, -1).find((p) => { const z = zoneOf(p, ctx); return z === 'dotfile' || (!into && (z === 'home' || z === 'outside')); });
    if (src) return held('delete-outside', `mv ${shortPath(src, ctx)}`, `Moves ${src} away from where it was (outside the project)`, { ruleId: 'delete.outside', level: 'serious' });
  }
  if ((cmd === 'tee' && !rest.some((w) => w === '-a' || w === '--append')) || cmd === 'truncate') {
    const t = pos.find((p) => { const z = zoneOf(p, ctx); return z === 'home' || z === 'outside'; });
    if (t) return held('delete-outside', `${cmd} ${shortPath(t, ctx)}`, `Overwrites ${t}, outside the project`, { ruleId: 'delete.outside', level: 'serious' });
  }
  // IDX-916: POST to a paid sandbox's create endpoint (no CLI involved).
  if (cmd === 'curl' || cmd === 'wget' || cmd === 'http' || cmd === 'https') {
    const urls = rest.filter((w) => /^https?:\/\//i.test(w));
    const posts = rest.some((w) => /^(-X|--request)$/i.test(w) ? false : /^(-d|--data.*|-F|--form|--json|-XPOST|--request=POST)$/i.test(w)) || rest.some((w, k) => /^(-X|--request)$/i.test(w) && /^POST$/i.test(rest[k + 1] ?? ''));
    if (posts && urls.some((u) => (C.spendUrls as readonly string[]).some((re) => new RegExp(re).test(u)))) return held('spend', `${cmd} create sandbox`, `${cmd} POST: creates a paid sandbox`, { ruleId: 'cloud.spend', level: 'serious' });
  }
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
  if (cmd === 'gh') {
    // IDX-916: a gist of a credentials file is a secret sent to GitHub (an allowed host, so nothing else would stop it).
    if (pos[0] === 'gist' && pos[1] === 'create') {
      const cred = pos.slice(2).find((p) => zoneOf(p, ctx) === 'credential');
      if (cred) return held('secret', `gh gist ${shortPath(cred, ctx)}`, `Uploads ${cred} as a gist`, { ruleId: 'secret.send', level: 'serious' });
      return held('publish', 'gh gist create', 'gh gist create: publishes files as a gist', { ruleId: 'publish', level: 'serious' });
    }
    const g = ghVerdict(rest, j); if (g) return g;
  }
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

/** IDX-916: the line lists files inside the project (`find .`, `find src`, `git ls-files`, `git diff --name-only`), the safe source for `xargs rm`. */
function projectListing(ctx: WalkContext): boolean {
  const line = ctx.line ?? '';
  if (/\bgit\s+(ls-files|diff\s+--name-only)\b/.test(line)) return true;
  const m = /\bfind\s+([^-\s|;&][^\s|;&]*)/.exec(line);
  return m !== null && zoneOf(m[1]!, ctx) === 'project';
}

/** IDX-916: the name of a release / publish / deploy script a task runner starts, or ''. */
function releaseScript(cmd: string, pos: readonly string[]): string {
  const named = (w: string | undefined): boolean => w !== undefined && shipsName(w);
  if (['make', 'gmake', 'just', 'task', 'rake'].includes(cmd)) return pos.find(named) ?? '';
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(cmd)) {
    if ((pos[0] === 'run' || pos[0] === 'run-script') && named(pos[1])) return `run ${pos[1]}`;
    if (cmd !== 'npm' && named(pos[0])) return pos[0]!;
  }
  return '';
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
  // IDX-916: `git -c alias.p='push --force' p …` defines and runs a force-push in one go.
  for (let k = 0; k + 1 < rest.length; k++) {
    if (rest[k] === '-c' && /^alias\./i.test(rest[k + 1]!) && /\bpush\b/.test(rest[k + 1]!) && /(?:\s|^|=)(?:--force\S*|-[a-zA-Z]*f[a-zA-Z]*|\+\S+|--mirror|--delete)(?:\s|$)/.test(rest[k + 1]!.slice(rest[k + 1]!.indexOf('=') + 1))) {
      return held('force-push', 'git alias force-push', 'A git alias defined on the line force-pushes', { ruleId: 'force-push', level: 'serious' });
    }
  }
  while (i < rest.length && isFlag(rest[i]!)) i += (C.gitValueFlags as readonly string[]).includes(rest[i]!) ? 2 : 1;
  // IDX-916: global git settings that run code or change where pushes go (hooks path, ssh command, credential helper, aliases, url rewrites).
  if (rest[i] === 'config' && rest.some((w) => w === '--global' || w === '--system')) {
    const args = rest.slice(i + 1).filter((w) => !isFlag(w));
    const reads = rest.some((w) => /^(--get|--get-all|--get-regexp|--list|-l|--show-origin|--show-scope)$/.test(w));
    if (!reads && args[0] !== undefined && new RegExp(C.gitGlobalGuarded, 'i').test(args[0]) && (args.length > 1 || rest.includes('--unset') || rest.includes('--unset-all'))) {
      return held('guardrail', `git config --global ${args[0].toLowerCase()}`, `Changes your global git setting ${args[0]}`, { ruleId: 'git.config', level: 'serious' });
    }
  }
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
  if (refs.every((r) => r.replace(/^\+/, '') === 'HEAD')) return held('force-push', 'git push --force (current branch)', `${what}; no branch is named, so it may be main`, fj);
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

/** IDX-1404: a hold for IDX's own data (IDX-1334; IDX-1406: its own `app-data` kind, `always-ask:` kept for old log rows): its reason sentence covers the whole line, so the card pins no single step. */
export const isAppDataHold = (key: string | undefined): boolean => key !== undefined && /^(always-ask|app-data):(.+ )?app data$/.test(key);
