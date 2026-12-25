import { APPROVALS } from './config.js';
import {
  APPROVAL_CARD, AWS_BOOLEAN_OPTIONS, CLOUD_CLIS, CLOUD_VERBS, STEP_DELETE, STEP_FILES, STEP_GIT, STEP_KEYWORDS, STEP_NETWORK, STEP_PACKAGE_INSTALL,
  STEP_PACKAGERS, STEP_READ_EXTRA, STEP_RUNS, STEP_TAG_ORDER, STEP_TAGS, STEP_TRIVIAL, STEP_WRAPPERS, type StepTag,
} from './config-approval-card.js';

/**
 * IDX-660: a shell command as the approval card shows it. Pure and browser-safe.
 * - `splitSteps` cuts the text at `;`, `&&`, `||`, `|`, `&` and new lines (quotes, `$( )`, backticks, here-docs, loops and `if`
 *   blocks stay whole), keeping each step's exact text and the operator before it, so the steps joined back ARE the command.
 * - `tagStep` gives a step one tag (reads / changes files / network / runs code / unknown / can spend money / deletes).
 * - `cloudAction` reads a cloud CLI's action by verb (describe/list/get/show = read; create/run/... = spend; delete/terminate = delete).
 * - `alwaysPatterns` / `commandAllowedBy`: the "Always allow" scope for CLIs whose approvals IDX remembers itself.
 */

export type StepOp = ';' | '&&' | '||' | '|' | '&' | '\n';
export interface RawStep { text: string; op: StepOp | null }
export interface CommandStep extends RawStep { tag: StepTag; provider: string | null; trivial: boolean }
export interface CommandDescription { steps: CommandStep[]; counted: CommandStep[]; danger: boolean }
export interface CloudAction { cli: string; provider: string; verb: 'read' | 'manage' | 'spend' | 'delete' | 'unknown'; action: string; pattern: string }

const RANK: Record<StepTag, number> = Object.fromEntries(STEP_TAG_ORDER.map((t, i) => [t, STEP_TAG_ORDER.length - i])) as Record<StepTag, number>;
const worse = (a: StepTag, b: StepTag): StepTag => (RANK[b] > RANK[a] ? b : a);
const OPEN_BLOCK = new Set(['for', 'while', 'until', 'if', 'case', 'select']);
const CLOSE_BLOCK = new Set(['done', 'fi', 'esac']);

/** Splits at the shell's list and pipe operators; never inside quotes, `$( )`, backticks, `( )`, here-docs or a loop/if block. */
export function splitSteps(cmd: string, deep = false): RawStep[] {
  const out: RawStep[] = [];
  let cur = '';
  let op: StepOp | null = null;
  let quote: string | null = null;
  let paren = 0; // $( ... ) and ( ... )
  let tick = false;
  let heredoc: string | null = null;
  let lineStart = 0;
  const flush = (next: StepOp): void => {
    const t = cur.trim();
    if (t !== '') { out.push({ text: t, op }); op = next; } else if (op === null || next !== '\n') op = out.length > 0 ? next : null;
    cur = '';
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (heredoc !== null) {
      if (c === '\n') {
        const line = cmd.slice(lineStart, i).replace(/^\t+/, '');
        lineStart = i + 1;
        // The delimiter line ends the here-doc, and its new line ends the step.
        if (line === heredoc) { heredoc = null; flush('\n'); continue; }
      }
      if (!deep) cur += c; // ticket 838: `deep` (simple commands) leaves a here-doc body out: it is text for the program, not commands
      continue;
    }
    if (quote) {
      cur += c;
      if (c === '\\' && quote === '"' && i + 1 < cmd.length) { cur += cmd[++i]; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '\\' && i + 1 < cmd.length) { cur += c + cmd[++i]; continue; }
    if (c === '\'' || c === '"') { quote = c; cur += c; continue; }
    if (c === '`') { tick = !tick; cur += c; continue; }
    if (c === '(') { if (!deep || (i > 0 && '$<>'.includes(cmd[i - 1]!))) paren++; cur += c; continue; }
    if (c === ')' && paren > 0) { paren--; cur += c; continue; }
    if (c === '<' && cmd[i + 1] === '<' && cmd[i + 2] !== '<') {
      const m = /^<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(cmd.slice(i));
      if (m) {
        cur += m[0];
        i += m[0].length - 1;
        // The body starts on the next line; the rest of this line (`| cmd`, `> file`) still belongs to the step.
        const nl = cmd.indexOf('\n', i + 1);
        if (nl < 0) continue;
        cur += cmd.slice(i + 1, nl + 1);
        i = nl;
        lineStart = nl + 1;
        heredoc = m[2]!;
        continue;
      }
    }
    if (paren > 0 || tick) { cur += c; continue; }
    const sep: StepOp | null = c === '\n' ? '\n' : c === ';' && cmd[i + 1] !== ';' ? ';'
      : c === '&' && cmd[i + 1] === '&' ? '&&' : c === '|' && cmd[i + 1] === '|' ? '||'
      : c === '|' ? '|' : c === '&' && cmd[i + 1] !== '>' && cmd[i - 1] !== '>' && cmd[i - 1] !== '<' ? '&' : null;
    if (sep === null) { cur += c; if (c === '\n') lineStart = i + 1; continue; }
    if (sep.length === 2) i++;
    flush(sep);
    if (sep === '\n') lineStart = i + 1;
  }
  const t = cur.trim();
  if (t !== '') out.push({ text: t, op });
  return deep ? out : mergeBlocks(out);
}

/** A block opened inside a step that only closes in a later one (`for x in a; do echo $x; done`) is joined back into one step. */
function mergeBlocks(steps: RawStep[]): RawStep[] {
  const out: RawStep[] = [];
  let depth = 0;
  for (const s of steps) {
    const words = s.text.split(/[\s;]+/);
    const opens = words.filter((w) => OPEN_BLOCK.has(w)).length;
    const closes = words.filter((w) => CLOSE_BLOCK.has(w)).length;
    if (depth > 0 && out.length > 0) {
      const prev = out[out.length - 1]!;
      out[out.length - 1] = { text: `${prev.text}${s.op === '\n' ? '\n' : s.op === ';' ? '; ' : ` ${s.op ?? ''} `}${s.text}`, op: prev.op };
    } else out.push(s);
    depth = Math.max(0, depth + opens - closes);
  }
  return out;
}

/** Words of one simple command (quotes removed) and its `>` targets. */
export function wordsOf(text: string): { words: string[]; redirects: string[] } {
  const words: string[] = [];
  const redirects: string[] = [];
  let cur = '';
  let has = false;
  let quote: string | null = null;
  let pending = false;
  let sub = 0; // ticket 838: depth of `$( … )`: its spaces do not cut words
  let tick = false;
  const end = (): void => {
    if (!has) return;
    if (pending) { redirects.push(cur); pending = false; } else words.push(cur);
    cur = ''; has = false;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) { if (c === quote) quote = null; else cur += c; continue; }
    if (c === '\'' || c === '"') { quote = c; has = true; continue; }
    if (c === '\\' && i + 1 < text.length) { cur += text[++i]; has = true; continue; }
    if (c === '>') {
      if (/^\d$/.test(cur) && has) { cur = ''; has = false; } else end();
      if (text[i + 1] === '>') i++;
      if (text[i + 1] === '&') { i++; while (/[\d-]/.test(text[i + 1] ?? '')) i++; continue; }
      pending = true;
      continue;
    }
    if (c === '&' && text[i + 1] === '>') { end(); pending = true; i++; continue; }
    if (c === '$' && text[i + 1] === '(') { sub++; cur += '$('; i++; has = true; continue; }
    if (c === '`') { tick = !tick; cur += c; has = true; continue; }
    // IDX-863: `(cmd 2>/dev/null)`: the `)` closes the group, it is not part of the redirect target (same rule as splitCommand).
    if (c === ')' && pending && has && sub === 0 && !tick && !/\$\(|`/.test(cur)) { end(); continue; }
    if (sub > 0 && c === '(') { sub++; cur += c; continue; }
    if (sub > 0 && c === ')') { sub--; cur += c; continue; }
    if ((sub > 0 || tick) && c !== '\n') { cur += c; has = true; continue; }
    if (c === ' ' || c === '\t' || c === '\n') { end(); continue; }
    cur += c; has = true;
  }
  end();
  return { words, redirects };
}

const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;

const RUNS_ITS_ARGUMENT = ['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'source', '.', 'eval', 'node', 'python', 'python3', 'ruby', 'perl', 'php', 'deno', 'bun', 'tsx', 'lua', 'java', 'npx', 'pnpx', 'bunx', 'uvx', 'uv', 'pipx', 'go', 'docker', 'podman', 'ssh', 'xargs', 'env', 'sudo', 'doas', 'nohup', 'exec', 'time', 'timeout', 'command', 'nice', 'caffeinate'];
/** `npm run x --help` hands the flag to the script x; `npm publish --help` only prints. */
const PACKAGE_RUNNERS = ['run', 'run-script', 'exec', 'x', 'dlx', 'create', 'init'];
const HELP_FLAGS = ['--help', '-h', '--version', '-V', '-version', 'help', 'version'];
/**
 * IDX-857: `<tool> [subcommand...] --help` (or `-h`, `--version`, `-V`) only prints text. True when one of those flags is present and
 * every other word after the command is a bare subcommand name, never another flag, a path, a `$VAR` or an `=` value: so
 * `daytona create --help` is help, but `rm -rf ~ --help` is not.
 */
export function isHelpOnly(words: readonly string[]): boolean {
  const rest = words.slice(1);
  if (!rest.some((w) => w.startsWith('-') && HELP_FLAGS.includes(w))) return false;
  // A bare word after these is a script, a package script, an image or a remote command that RUNS with the flag as its argument.
  const cmd = (words[0] ?? '').split('/').pop() ?? '';
  const runsWord = RUNS_ITS_ARGUMENT.includes(cmd);
  const pkgManager = ['npm', 'pnpm', 'yarn', 'bun'].includes(cmd);
  return rest.every((w) => HELP_FLAGS.includes(w) || (!runsWord && /^[A-Za-z][\w:-]*$/.test(w) && !(pkgManager && PACKAGE_RUNNERS.includes(w))));
}

/** The action a cloud CLI is asked to do, by its verb. `null` when `words[0]` is not a cloud CLI. */
export function cloudAction(words: readonly string[]): CloudAction | null {
  const cli = (words[0] ?? '').split('/').pop() ?? '';
  const def = CLOUD_CLIS[cli];
  if (!def) return null;
  const positional: string[] = [];
  // IDX-857: asking for help or the version is a read, whatever the subcommand would do.
  if (isHelpOnly(words)) return { cli, provider: def.provider, verb: 'read', action: words.slice(1).filter((w) => !isFlag(w)).join(' '), pattern: `${cli} --help` };
  if (def.path === 'aws') {
    for (let i = 1; i < words.length && positional.length < 2; i++) {
      const w = words[i]!;
      if (isFlag(w)) { if (!w.includes('=') && !AWS_BOOLEAN_OPTIONS.includes(w)) i++; continue; }
      positional.push(w);
    }
    const action = positional[1] ?? '';
    const verb = verbOf(action);
    const stem = /^[a-z]+-/.exec(action)?.[0];
    const pattern = [cli, positional[0] ?? '', verb !== 'unknown' && stem ? `${stem}*` : action].filter(Boolean).join(' ');
    return { cli, provider: def.provider, verb, action: positional.slice(0, 2).join(' '), pattern };
  }
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (isFlag(w)) break;
    positional.push(w);
    if (verbOf(w) !== 'unknown') {
      return { cli, provider: def.provider, verb: verbOf(w), action: positional.join(' '), pattern: [cli, ...positional].join(' ') };
    }
  }
  return { cli, provider: def.provider, verb: 'unknown', action: positional.join(' '), pattern: [cli, ...positional.slice(0, 2)].join(' ') };
}

function verbOf(action: string): CloudAction['verb'] {
  const a = action.toLowerCase();
  if (CLOUD_VERBS.delete.test(a)) return 'delete';
  if (CLOUD_VERBS.read.test(a)) return 'read';
  if (CLOUD_VERBS.manage.test(a)) return 'manage';
  if (CLOUD_VERBS.spend.test(a)) return 'spend';
  return 'unknown';
}

/** The simple commands inside a step (a loop or `if` holds several). Keywords and `for x in …` headers are dropped. */
function simpleCommands(text: string): string[][] {
  const out: string[][] = [];
  // ticket 838: split like the shell does (quotes, `$( )` and here-doc bodies stay whole), never inside a payload string.
  for (const part of splitSteps(text, true).map((s) => s.text)) {
    let { words } = wordsOf(part);
    const { redirects } = wordsOf(part);
    while (words.length > 0 && STEP_KEYWORDS.includes(words[0]!)) words = words.slice(1);
    // IDX-861: a subshell group `( cmd … )` runs its commands; the opening bracket is not part of the first word.
    if (words.length > 0 && words[0]!.startsWith('(') && !words[0]!.startsWith('((')) { words = [words[0]!.slice(1), ...words.slice(1)].filter((w) => w !== ''); }
    // IDX-861 / IDX-863: a `case` arm label (`*:*) A=x`), the closing `esac`, and a comment are shell grammar, not commands.
    if (words.length > 1 && /^[^\s=()]*\)$/.test(words[0]!)) words = words.slice(1);
    if (words[0] === 'for' || words[0] === 'select' || words[0] === 'case' || words[0] === 'esac' || /^[^\s=()]*\)$/.test(words[0] ?? '') || words[0]?.startsWith('#')) continue;
    if (words.length > 0 || redirects.length > 0) out.push(redirects.length > 0 ? [...words, ...redirects.map((r) => `>${r}`)] : words);
  }
  return out;
}

function tagWords(raw: readonly string[]): { tag: StepTag; provider: string | null; trivial: boolean; pattern: string | null } {
  let words = raw.filter((w) => !w.startsWith('>'));
  const redirects = raw.filter((w) => w.startsWith('>')).map((w) => w.slice(1)).filter((r) => r !== '/dev/null' && !r.startsWith('&'));
  let floor: StepTag = redirects.length > 0 ? 'files' : 'read';
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words = words.slice(1);
  // IDX-861: `command -v tool` only looks the tool up.
  if (words[0] === 'command' && /^-[vV]$/.test(words[1] ?? '')) return { tag: worse(floor, 'read'), provider: null, trivial: false, pattern: 'command -v' };
  while (words.length > 0 && STEP_WRAPPERS.includes(words[0]!)) {
    if (words[0] === 'sudo' || words[0] === 'doas') floor = worse(floor, 'files');
    words = words.slice(1);
    while (words.length > 0 && (isFlag(words[0]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!) || /^\d+[smhd]?$/.test(words[0]!))) words = words.slice(1);
  }
  const at = (tag: StepTag, provider: string | null = null, pattern: string | null = null) => ({ tag: worse(floor, tag), provider, trivial: false, pattern });
  if (words.length === 0) return { tag: floor, provider: null, trivial: redirects.length === 0, pattern: null };
  const cmd = words[0]!.split('/').pop()!;
  const sub = words.slice(1).find((w) => !isFlag(w)) ?? '';
  if (STEP_TRIVIAL.includes(cmd) || /^[A-Za-z_][\w-]*\(\)$/.test(cmd)) return redirects.length > 0 ? at('files', null, cmd) : { tag: 'read', provider: null, trivial: true, pattern: null };
  // IDX-857: `<tool> --help` and `--version` only print.
  if (isHelpOnly(words)) return at('read', null, `${cmd} --help`);
  const cloud = cloudAction(words);
  if (cloud) return at(cloud.verb === 'unknown' ? 'unknown' : cloud.verb, cloud.provider, cloud.pattern);
  // IDX-858: stopping a process or a job. `kill -0` only asks whether the process is there.
  if (cmd === 'kill') return at(words.slice(1).some((w) => /^(-0|-s0|-n0)$/.test(w)) ? 'read' : 'manage', null, 'kill');
  if (cmd === 'pkill' || cmd === 'killall') return at('manage', null, cmd);
  if (STEP_DELETE.includes(cmd)) return at('delete', null, cmd);
  if (cmd === 'find') return at(words.includes('-delete') ? 'delete' : words.some((w) => ['-exec', '-execdir', '-ok'].includes(w)) ? 'runs' : 'read', null, cmd);
  if (cmd === 'git') {
    if ((STEP_GIT.delete as readonly string[]).includes(sub)) return at('delete', null, `git ${sub}`);
    if ((STEP_GIT.network as readonly string[]).includes(sub)) return at('network', null, `git ${sub}`);
    if ((STEP_GIT.read as readonly string[]).includes(sub) || sub === '') return at('read', null, `git ${sub}`.trim());
    return at('files', null, `git ${sub}`);
  }
  if ((cmd === 'sed' || cmd === 'perl') && words.some((w) => /^-[a-zA-Z]*i/.test(w))) return at('files', null, cmd);
  if (STEP_FILES.includes(cmd)) return at('files', null, cmd);
  if (cmd === 'rsync' || cmd === 'gh') return at('network', null, `${cmd} ${sub}`.trim());
  if (STEP_NETWORK.includes(cmd)) return at('network', null, cmd);
  if (STEP_PACKAGERS.includes(cmd)) return at(STEP_PACKAGE_INSTALL.includes(sub) ? 'files' : 'runs', null, `${cmd} ${sub}`.trim());
  if (STEP_RUNS.includes(cmd) || words[0]!.startsWith('./') || words[0]!.startsWith('/')) return at('runs', null, `${cmd} ${sub === '-' || sub.startsWith('<<') || sub === '' ? (words.some((w) => w.startsWith('<<') || w === '-') ? 'heredoc' : '') : sub}`.trim());
  if ((APPROVALS.readCommands as readonly string[]).includes(cmd) || STEP_READ_EXTRA.includes(cmd) || cmd === '[' || cmd === '[[') return at('read', null, cmd);
  return at('unknown', null, cmd);
}

/** One step's tag: the worst of the simple commands inside it. */
export function tagStep(text: string): { tag: StepTag; provider: string | null; trivial: boolean } {
  let tag: StepTag = 'read';
  let provider: string | null = null;
  let trivial = true;
  for (const words of simpleCommands(text)) {
    const t = tagWords(words);
    if (!t.trivial) trivial = false;
    if (RANK[t.tag] > RANK[tag] || (provider === null && t.provider !== null && t.tag === tag)) { tag = worse(tag, t.tag); provider = t.provider ?? provider; }
  }
  return { tag, provider, trivial };
}

export function describeCommand(cmd: string): CommandDescription {
  const steps = splitSteps(cmd).map((s): CommandStep => ({ ...s, ...tagStep(s.text) }));
  const counted = steps.filter((s) => !s.trivial);
  return { steps, counted, danger: steps.some((s) => STEP_TAGS[s.tag].danger) };
}

/**
 * The card's first line: "Grok wants to run 3 read-only checks (2 on AWS)".
 * ticket 753: `heldTexts` are steps Bypass held. They count as "held", not as their tag
 * ("1 held · 2 run code · 6 read-only").
 */
export function commandHeadline(d: CommandDescription, agent: string, heldTexts?: readonly string[]): string {
  const c = APPROVAL_CARD.copy;
  const all = d.counted.length > 0 ? d.counted : d.steps;
  const held = heldTexts && heldTexts.length > 0 ? all.filter((s) => heldTexts.includes(s.text)) : [];
  const counted = held.length > 0 ? all.filter((s) => !heldTexts!.includes(s.text)) : all;
  if (held.length > 0 && held.length + counted.length > 1) {
    const parts = [c.held(held.length), ...STEP_TAG_ORDER.map((t) => [t, counted.filter((s) => s.tag === t).length] as const).filter(([, n]) => n > 0).map(([t, n]) => STEP_TAGS[t].count(n))];
    return c.mixed(agent, held.length + counted.length, parts.join(' · '));
  }
  if (counted.length === 0) return c.one(agent, STEP_TAGS.unknown.one);
  const providers = [...new Set(counted.map((s) => s.provider).filter((p): p is string => p !== null))];
  if (counted.length === 1) {
    const s = counted[0]!;
    if (s.tag === 'delete' && s.provider === null) return c.deleteFiles(agent);
    return c.one(agent, s.provider ? c.oneCloud(STEP_TAGS[s.tag].one, s.provider) : STEP_TAGS[s.tag].one);
  }
  if (counted.every((s) => s.tag === 'read')) {
    const onCloud = counted.filter((s) => s.provider !== null).length;
    if (providers.length === 1 && onCloud === counted.length) return c.allRead(agent, counted.length, providers[0]!);
    return c.allRead(agent, counted.length, null) + (providers.length === 1 && onCloud > 0 ? c.someCloud(onCloud, providers[0]!) : '');
  }
  const parts = STEP_TAG_ORDER.map((t) => [t, counted.filter((s) => s.tag === t).length] as const).filter(([, n]) => n > 0).map(([t, n]) => STEP_TAGS[t].count(n));
  return c.mixed(agent, counted.length, parts.join(', '));
}

const VALUE_FLAGS = ['--dir', '-C', '--filter', '-F', '--prefix', '--cwd', '-w', '--workspace'];
const PLAIN_PUSH_FLAGS = ['-u', '--set-upstream'];

/** The first word after the program name that is not a flag or a flag's value (`pnpm --dir apps/x test` -> `test`). */
function subcommandOf(words: readonly string[]): { sub: string; rest: string[] } {
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (VALUE_FLAGS.includes(w)) { i++; continue; }
    if (isFlag(w)) continue;
    return { sub: w, rest: words.slice(i + 1) };
  }
  return { sub: '', rest: [] };
}

/** One simple command in plain words, or null when IDX cannot name it without guessing (an unknown flag, a program it does not know). */
function plainPhrase(raw: readonly string[]): string | null {
  const P = APPROVAL_CARD.copy.plain;
  const redirects = raw.filter((w) => w.startsWith('>')).map((w) => w.slice(1)).filter((r) => r !== '' && r !== '/dev/null');
  const words = raw.filter((w) => !w.startsWith('>'));
  const cmd = (words[0] ?? '').split('/').pop() ?? '';
  if (redirects.length === 1 && STEP_TRIVIAL.includes(cmd)) return P.writeFile(redirects[0]!);
  if (redirects.length > 0) return null;
  const { sub, rest } = subcommandOf(words);
  const flags = words.slice(1).filter(isFlag);
  const operands = rest.filter((w) => !isFlag(w));
  if (cmd === 'git') {
    if (sub === 'push' && flags.every((f) => PLAIN_PUSH_FLAGS.includes(f))) return P.push(operands[0] ?? null);
    if ((sub === 'pull' || sub === 'fetch') && flags.length === 0) return P.pull(operands[0] ?? null);
    if (sub === 'commit' && flags.every((f) => ['-m', '-a', '-am'].includes(f))) return P.commit;
    return null;
  }
  const bare = words.slice(1).filter((w) => !isFlag(w));
  if (cmd === 'mkdir' && bare.length === 1 && flags.every((f) => f === '-p')) return P.makeFolder(bare[0]!);
  if (cmd === 'touch' && words.length === 2 && !isFlag(words[1]!)) return P.touch(words[1]!);
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(cmd)) {
    const script = sub === 'run' || sub === 'run-script' ? operands[0] ?? '' : sub;
    if (script === 'test') return P.runTests;
    if (script === 'build') return P.runBuild;
    if (['install', 'i', 'add', 'ci'].includes(script)) return P.install;
    if (/^[a-z][a-z0-9:_-]*$/.test(script) && script !== '' && (sub === 'run' || sub === 'run-script')) return P.runScript(script);
    return null;
  }
  if ((cmd === 'curl' || cmd === 'wget') && flags.every((f) => ['-s', '-S', '-L', '-sS', '-sL', '-fsSL', '-O', '-o'].includes(f))) {
    const url = words.find((w) => /^https?:\/\//.test(w));
    try { return url ? P.download(new URL(url).hostname) : null; } catch { return null; }
  }
  return null;
}

/**
 * Plain words for the whole command ("Claude wants to create the folder notes and write notes/today.md"), or null when any
 * step cannot be named exactly: the count line then stays. Never softens risk: the chip and the hold rules read the tags, not this text.
 */
export function commandPlainSentence(d: CommandDescription, agent: string, heldTexts?: readonly string[]): string | null {
  if (heldTexts && heldTexts.length > 0) return null;
  const steps = d.counted;
  if (steps.length === 0 || steps.length > 3 || d.danger) return null;
  const parts: string[] = [];
  for (const s of steps) {
    const cmds = simpleCommands(s.text).filter((w) => !tagWords(w).trivial || w.some((x) => x.startsWith('>')));
    if (cmds.length !== 1) return null;
    const p = plainPhrase(cmds[0]!);
    if (p === null) return null;
    parts.push(p);
  }
  return APPROVAL_CARD.copy.plain.sentence(agent, parts);
}

/**
 * ticket 838: true when the line really pipes a download into a shell (`curl … | sh`, `bash <(curl …)`): read off the steps the shell
 * will run, never off text inside a quoted string, a here-doc body or a JSON payload sent to an API.
 */
export function downloadsAndRuns(cmd: string): boolean {
  const SHELL = /^(ba|z|da|k)?sh$/;
  const headOf = (text: string): { head: string; words: string[] } => {
    let words = wordsOf(text).words;
    while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!)) words = words.slice(1);
    while (words.length > 0 && ['sudo', 'doas', 'env', 'exec', 'command', 'nohup'].includes(words[0]!)) { words = words.slice(1); while (words.length > 0 && (isFlag(words[0]!) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!))) words = words.slice(1); }
    return { head: (words[0] ?? '').split('/').pop() ?? '', words };
  };
  const steps = splitSteps(cmd, true);
  for (let i = 0; i < steps.length; i++) {
    const { head, words } = headOf(steps[i]!.text);
    if (!SHELL.test(head)) continue;
    if (words.slice(1).some((w) => /^<\(\s*(curl|wget)$/.test(w))) return true;
    const prev = steps[i - 1];
    if (steps[i]!.op === '|' && prev && ['curl', 'wget'].includes(headOf(prev.text).head)) return true;
  }
  return false;
}

/** "Always allow" patterns for a command: one per non-trivial simple command ("aws ec2 describe-*", "test", "git status"). */
export function alwaysPatterns(cmd: string): string[] {
  const out: string[] = [];
  for (const s of splitSteps(cmd)) {
    for (const words of simpleCommands(s.text)) {
      const t = tagWords(words);
      if (t.trivial) continue;
      const p = t.pattern ?? '?';
      if (!out.includes(p)) out.push(p);
    }
  }
  return out;
}

/** True when every non-trivial part of `cmd` is covered by a remembered pattern (and the command has at least one). */
export function commandAllowedBy(remembered: ReadonlySet<string>, cmd: string): boolean {
  const ps = alwaysPatterns(cmd);
  return ps.length > 0 && !ps.includes('?') && ps.every((p) => remembered.has(p));
}

/**
 * What Claude is sent on "Always allow": its own "saved to this project" suggestions when it has any, else all of them with the
 * rules saved to the project. The Claude driver sends this list and the button below words this list, so the two cannot differ.
 */
export function claudeAlwaysUpdates<T extends { type: string; destination?: string }>(suggestions: readonly T[]): T[] {
  const local = suggestions.filter((s) => s.destination === 'localSettings');
  if (local.length > 0) return local;
  return suggestions.map((s) => (s.type === 'addRules' ? { ...s, destination: 'localSettings' } : s));
}

/** What "Always allow" covers, as the button says it. `cli`: the chat's CLI; `suggestions`: Claude's own rule offers. */
export type AlwaysScope =
  | { kind: 'patterns'; patterns: string[]; hint: string }
  | { kind: 'rules'; patterns: string[]; hint: string }
  /** Claude: more than rules (a mode, a folder). `patterns` is everything it grants; `rules` of them are command rules. */
  | { kind: 'grants'; patterns: string[]; rules: number; chatOnly: boolean; hint: string }
  | { kind: 'exact'; command: boolean; hint: string }
  | { kind: 'tool'; tool: string; hint: string };

type Suggestion = { type: string; destination?: string; behavior?: unknown; rules?: unknown; mode?: unknown; directories?: unknown };

function claudeScope(suggestions: readonly unknown[], command: boolean): AlwaysScope {
  const c = APPROVAL_CARD.copy;
  const rules: string[] = [];
  const grants: string[] = [];
  const kept = new Set<'chat' | 'project' | 'user'>();
  const keeps = (s: Suggestion): void => { kept.add(s.destination === 'userSettings' ? 'user' : s.destination === 'localSettings' || s.destination === 'projectSettings' ? 'project' : 'chat'); };
  for (const s of claudeAlwaysUpdates(suggestions.filter((x): x is Suggestion => typeof (x as { type?: unknown } | null)?.type === 'string'))) {
    if ((s.type === 'addRules' || s.type === 'replaceRules') && (s.behavior ?? 'allow') === 'allow' && Array.isArray(s.rules)) {
      for (const x of s.rules) {
        const { ruleContent, toolName } = x as { ruleContent?: unknown; toolName?: unknown };
        const rule = typeof ruleContent === 'string' && ruleContent !== '' ? ruleContent.replace(/:\*$/, ' *') : typeof toolName === 'string' ? toolName : '';
        if (rule !== '') { rules.push(rule); keeps(s); }
      }
    } else if (s.type === 'setMode' && typeof s.mode === 'string') {
      const words = (c.alwaysModes as Readonly<Record<string, string>>)[s.mode];
      if (words !== undefined) { grants.push(words); keeps(s); }
    } else if (s.type === 'addDirectories' && Array.isArray(s.directories)) {
      for (const d of s.directories) if (typeof d === 'string' && d !== '') { grants.push(c.alwaysFolder(d)); keeps(s); }
    }
  }
  const hint = kept.size > 1 ? c.alwaysHintMixed : kept.has('user') ? c.alwaysHintUser : kept.has('project') ? c.alwaysHintProject : c.alwaysHintChat;
  if (grants.length > 0) return { kind: 'grants', patterns: [...rules, ...grants], rules: rules.length, chatOnly: kept.size === 1 && kept.has('chat'), hint };
  return rules.length > 0 ? { kind: 'rules', patterns: rules, hint } : { kind: 'exact', command, hint: c.alwaysHintChat };
}

export function alwaysScope(cli: string, p: { tool: string; displayName?: string | undefined; input: unknown; suggestions?: readonly unknown[] | undefined }): AlwaysScope {
  const c = APPROVAL_CARD.copy;
  const command = typeof (p.input as { command?: unknown } | null)?.command === 'string' ? (p.input as { command: string }).command : null;
  if (cli === 'claude') return claudeScope(p.suggestions ?? [], command !== null);
  if (cli === 'cursor') return { kind: 'exact', command: command !== null, hint: c.alwaysHintChat };
  // Grok and Gemini (ACP): a shell command is remembered by its patterns; any other tool by its name, for this chat.
  if (p.tool === 'Bash' && command !== null) {
    const ps = alwaysPatterns(command);
    if (ps.length > 0 && !ps.includes('?')) return { kind: 'patterns', patterns: ps, hint: cli === 'grok' ? c.alwaysHintGrok : c.alwaysHintChat };
    return { kind: 'exact', command: true, hint: c.alwaysHintChat };
  }
  return { kind: 'tool', tool: p.displayName ?? p.tool, hint: c.alwaysHintChat };
}

/** The button text for a scope. */
export function alwaysLabel(s: AlwaysScope): string {
  const c = APPROVAL_CARD.copy;
  if (s.kind === 'exact') return s.command ? c.alwaysExact : c.alwaysExactRequest;
  if (s.kind === 'tool') return c.alwaysTool(s.tool);
  const cut = (x: string): string => (x.length > APPROVAL_CARD.alwaysPatternChars ? `${x.slice(0, APPROVAL_CARD.alwaysPatternChars - 1)}…` : x);
  const list = s.kind === 'grants' ? s.patterns.slice(0, s.rules) : s.patterns;
  const shown = list.slice(0, APPROVAL_CARD.alwaysShown).map(cut).join(' · ');
  const more = Math.max(0, list.length - APPROVAL_CARD.alwaysShown);
  if (s.kind === 'patterns') return c.chatPatterns(shown, more);
  if (s.kind === 'rules') return c.alwaysPatterns(shown, more);
  // A mode or a folder is never cut or counted away: it is the widest part of what is granted.
  const all = [...(s.rules > 0 ? [`${shown}${more > 0 ? ` +${more} more` : ''}`] : []), ...s.patterns.slice(s.rules)].join(' · ');
  return s.chatOnly ? c.chatPatterns(all, 0) : c.alwaysPatterns(all, 0);
}

/**
 * IDX-660: what a CLI driver remembers after "Always allow" (Grok and Gemini over ACP; Claude and Cursor have their own).
 * A shell command is remembered by its patterns (`alwaysPatterns`), or exactly when it has a part with no pattern; any other
 * tool by its name. `alwaysScope` says the same thing on the button, so the label and the behaviour cannot drift apart.
 */
export class AlwaysAllowMemory {
  readonly #tools = new Set<string>();
  readonly #patterns = new Set<string>();
  readonly #exact = new Set<string>();
  allows(tool: string, command: string | null): boolean {
    if (command === null) return this.#tools.has(tool);
    return this.#exact.has(command) || commandAllowedBy(this.#patterns, command);
  }
  remember(tool: string, command: string | null): void {
    if (command === null) { this.#tools.add(tool); return; }
    const ps = alwaysPatterns(command);
    if (ps.length > 0 && !ps.includes('?')) for (const p of ps) this.#patterns.add(p);
    else this.#exact.add(command);
  }
}
