import { splitSteps, wordsOf } from '@idx/protocol/command-steps';
import { STEP_ROWS } from '#config';

/**
 * ticket 1656: a plain name for a shell command that has no description from the agent. The setup in front (`cd X &&`, `export`, `set -e`,
 * variable assignments, `sudo`, `env`, `time`) is skipped; what is left is named by its program and its key target:
 * `cd /tmp && curl -sL https://host/opencode.zip -o o.zip && unzip -o o.zip` -> "Downloaded opencode.zip, unzipped o.zip".
 * Pure, no model. Null when the command is only setup (the caller says "Ran a command").
 */
const SETUP = new Set(['cd', 'pushd', 'popd', 'export', 'set', 'unset', 'true', 'false', ':', 'ulimit', 'umask', 'alias', 'shopt', 'trap', 'wait', 'sleep', 'clear']);
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'nohup', 'time', 'command', 'exec', 'nice', 'caffeinate', 'timeout', 'stdbuf']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const VALUE_FLAGS = new Set(['--dir', '-C', '--filter', '-F', '--prefix', '--cwd', '-w', '--workspace']);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
const isFlag = (w: string): boolean => w.startsWith('-') && w.length > 1;
const base = (p: string): string => p.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? p;
const tidy = (s: string): string => (s.length > STEP_ROWS.commandTitleTargetMax ? `${s.slice(0, STEP_ROWS.commandTitleTargetMax - 1)}…` : s);
/** A word that is not a real value (a shell variable or a substitution). */
const dynamic = (w: string): boolean => w.includes('$') || w.includes('`');

/** The command's steps that do something: one word list each, wrappers and variable assignments removed, setup and comments left out. */
export function meaningfulSteps(command: string): string[][] {
  const out: string[][] = [];
  for (const step of splitSteps(command)) {
    if (step.text.trim().startsWith('#')) continue;
    let words = wordsOf(step.text).words;
    for (;;) {
      while (words.length > 0 && ASSIGN.test(words[0]!)) words = words.slice(1);
      if (words.length > 0 && WRAPPERS.has(words[0]!)) {
        words = words.slice(1);
        while (words.length > 0 && (isFlag(words[0]!) || ASSIGN.test(words[0]!) || (/^\d+[smhd]?$/.test(words[0]!)))) words = words.slice(1);
        continue;
      }
      break;
    }
    if (words.length === 0) continue;
    const program = base(words[0]!);
    if (SETUP.has(program) || program === '[' || program === '[[') continue;
    out.push(words);
  }
  return out;
}

const operands = (words: readonly string[]): string[] => {
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i]!;
    if (VALUE_FLAGS.has(w)) { i++; continue; }
    if (isFlag(w)) continue;
    out.push(w);
  }
  return out;
};

/** Interpreters, and what a script handed to them on the line or through `<<` is called. */
const SCRIPT_OF: Readonly<Record<string, string>> = { python: 'Python', python3: 'Python', node: 'Node', deno: 'Deno', bun: 'Bun', tsx: 'TypeScript', ruby: 'Ruby', perl: 'Perl', bash: 'shell', sh: 'shell', zsh: 'shell' };
const READERS = new Set(['cat', 'head', 'tail', 'less', 'bat']);
const WROTE = ':wrote';
const FILTERS = new Set(['cat', 'head', 'tail', 'grep', 'sed', 'awk', 'sort', 'uniq', 'wc', 'tr', 'cut', 'echo', 'printf', 'tee', 'xargs', 'column']);

/**
 * ticket 1895: a script typed into the command (`python3 - <<'E' … E`) is not words of the command. Its lines are left out, and a file written that way
 * (`cat > a.py <<E`) is named as written, so a step reads "Wrote a.py, ran a.py" and never "Ran cat <<E".
 */
export function withoutHeredocs(command: string): string {
  const out: string[] = [];
  let until: string | null = null;
  for (const line of command.split('\n')) {
    if (until !== null) { if (line.trim() === until) until = null; continue; }
    const m = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line);
    if (!m || line[m.index + 2] === '<') { out.push(line); continue; }
    until = m[2]!;
    out.push(line.replace(m[0], ' ').replace(/(^|[\s;&|(])(?:cat|tee)\s*>{1,2}\s*("[^"]+"|'[^']+'|[^\s;&|]+)/, `$1${WROTE} $2`));
  }
  return out.join('\n');
}

interface Phrase { text: string; verb: boolean }

/** One simple command in a few words: a verb phrase for the well-known ones, else the program and its first real operand. */
function phrase(words: readonly string[]): Phrase {
  const program = base(words[0]!);
  const ops = operands(words).filter((w) => !dynamic(w));
  if (program === 'curl' || program === 'wget') {
    const url = ops.find((w) => /^[a-z]+:\/\//i.test(w));
    let target = '';
    if (url) { try { const u = new URL(url); target = base(u.pathname) || u.hostname; } catch { target = ''; } }
    return { text: `Downloaded${target ? ` ${tidy(target)}` : ''}`, verb: true };
  }
  const first = ops[0] ? tidy(base(ops[0])) : '';
  if (words[0] === WROTE) return { text: first ? `Wrote ${first}` : 'Wrote a file', verb: true };
  const script = SCRIPT_OF[program];
  if (script) {
    const inline = words.some((w) => w === '-c' || w === '-e' || w === '--eval' || w === '-p') || ops.length === 0 || ops[0] === '-';
    return inline && !words.includes('-m') ? { text: `a ${script} script`, verb: false } : { text: first, verb: false };
  }
  if (program === 'sqlite3' || program === 'psql' || program === 'mysql') return { text: `Queried ${ops[0] && /\.(db|sqlite3?)$/i.test(ops[0]) ? first : 'a database'}`, verb: true };
  if (program === 'grep' || program === 'rg' || program === 'egrep') return { text: first ? `Searched for ${tidy(ops[0]!)}` : 'Searched files', verb: true };
  if (READERS.has(program)) return { text: first ? `Read ${first}` : 'Read the output', verb: true };
  if (program === 'sed' && words.includes('-n')) return { text: ops.length > 1 ? `Read ${tidy(base(ops.at(-1)!))}` : 'Read the output', verb: true };
  if (program === 'ls') return { text: first ? `Listed ${first}` : 'Listed files', verb: true };
  if (program === 'find' || program === 'fd') return { text: 'Looked for files', verb: true };
  if (program === 'for' || program === 'while' || program === 'until') return { text: 'a loop', verb: false };
  if (program === 'unzip') return { text: `Unzipped${ops[0] ? ` ${tidy(base(ops[0]))}` : ''}`, verb: true };
  if (program === 'tar') {
    const file = ops.find((w) => /\.(tar|tgz|gz|bz2|xz|zip)\b/i.test(w)) ?? ops[0];
    return { text: `Extracted${file ? ` ${tidy(base(file))}` : ''}`, verb: true };
  }
  if (program === 'mkdir') return { text: `Made folder${ops[0] ? ` ${tidy(base(ops[0]))}` : ''}`, verb: true };
  if (program === 'rm') return { text: `Removed${ops[0] ? ` ${tidy(base(ops[0]))}` : ''}`, verb: true };
  if (program === 'git') return { text: `git ${ops[0] ?? ''}`.trim(), verb: false };
  if (PACKAGE_MANAGERS.has(program)) {
    const sub = ops[0] ?? '';
    const script = sub === 'run' || sub === 'run-script' || sub === 'exec' ? ops[1] ?? sub : sub;
    return { text: `${program} ${tidy(script)}`.trim(), verb: false };
  }
  const target = ops[0] ? tidy(base(ops[0])) : '';
  return { text: `${program}${target ? ` ${target}` : ''}`, verb: false };
}

/** A plain name for the command, or null when it is only setup. At most `commandTitleSteps` steps are named, then "…". */
export function commandTitle(command: string): string | null {
  // A reader at the end of a pipe (`| head -5`, `| grep x`) only trims what was printed: it is named when it is all there is.
  const all = meaningfulSteps(withoutHeredocs(command));
  const acting = all.filter((w) => !(FILTERS.has(base(w[0]!)) && operands(w).filter((o) => !dynamic(o)).length < (base(w[0]!) === 'grep' || base(w[0]!) === 'sed' ? 2 : 1)));
  const steps = acting.length > 0 ? acting : all;
  if (steps.length === 0) return null;
  const shown = steps.slice(0, STEP_ROWS.commandTitleSteps).map(phrase);
  let out = '';
  let ran = false;
  shown.forEach((p, i) => {
    let piece = p.text;
    if (!p.verb && !ran) { piece = `${i === 0 ? 'Ran' : 'ran'} ${piece}`; ran = true; }
    else if (i > 0 && p.verb) piece = piece.charAt(0).toLowerCase() + piece.slice(1);
    out += i === 0 ? piece : `, ${piece}`;
  });
  return steps.length > shown.length ? `${out}, …` : out;
}
