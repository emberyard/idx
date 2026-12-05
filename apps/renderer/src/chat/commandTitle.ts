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
  const steps = meaningfulSteps(command);
  if (steps.length === 0) return null;
  const shown = steps.slice(0, STEP_ROWS.commandTitleSteps).map(phrase);
  let out = '';
  let ran = false;
  shown.forEach((p, i) => {
    let piece = p.text;
    if (!p.verb && !ran) { piece = `Ran ${piece}`; ran = true; }
    else if (i > 0 && p.verb) piece = piece.charAt(0).toLowerCase() + piece.slice(1);
    out += i === 0 ? piece : `, ${piece}`;
  });
  return steps.length > shown.length ? `${out}, …` : out;
}
