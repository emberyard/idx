import { RUN_SHELL } from '#config';

/*
 * ticket 541: the logic behind Run / Paste on a shell code block. Pure (no React, no store, no terminal): detection of a shell block,
 * the text that is actually sent (prompts stripped), the risk check that decides whether Run asks first, the remembered answers
 * of this session, and the blocks of an answer. The terminal side (finding a tab, the bracketed paste payload) lives in
 * `apps/renderer/src/terminal/shell-payload.ts` and `store/actions.ts` `sendToTerminal`.
 */

const SHELL_LANGS: ReadonlySet<string> = new Set(RUN_SHELL.languages);
const KNOWN: ReadonlySet<string> = new Set(RUN_SHELL.knownCommands);
const PROMPT = /^\s*[$%]\s+/;

const lines = (code: string): string[] => code.replace(/\r\n?/g, '\n').split('\n');

/** The first word of a line that is a command, past `NAME=value` prefixes (`FOO=1 npm test` is `npm`). */
function firstWord(line: string): string {
  const words = line.trim().split(/\s+/);
  let i = 0;
  while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
  return (words[i] ?? '').replace(/^["'(]+/, '');
}

/**
 * Does this fenced block get Run and Paste? Only a block fenced as sh / bash / zsh / shell / console (or their spellings in
 * `RUN_SHELL.languages`). A block with NO language qualifies only when its first line starts with a `$` prompt or a known
 * command; a block fenced as anything else (ts, json, python, diff, text...) never does, whatever its first line looks like.
 */
export function isShellBlock(lang: string | undefined, code: string): boolean {
  if (code.trim() === '') return false;
  const l = (lang ?? '').trim().toLowerCase();
  if (l !== '') return SHELL_LANGS.has(l);
  const first = lines(code).find((x) => x.trim() !== '');
  if (first === undefined) return false;
  if (PROMPT.test(first)) return true;
  return KNOWN.has(firstWord(first));
}

/**
 * The text that is sent: with `$ ` / `% ` prompts at the start of lines, only those lines (prompt removed; their `\`
 * continuation lines kept) and no output lines; otherwise the whole block. Blank lines at both ends are dropped; the middle is untouched.
 */
/** One heredoc opener. The marker is matched on its own line; `<<-` ignores leading tabs on that line. */
function heredocOps(command: string): { marker: string; strip: boolean }[] {
  const out: { marker: string; strip: boolean }[] = [];
  const re = /<<-?\s*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([A-Za-z_][A-Za-z0-9_]*))/g;
  for (const m of command.matchAll(re)) {
    const marker = m[1] ?? m[2] ?? m[3] ?? '';
    if (marker !== '') out.push({ marker, strip: m[0].startsWith('<<-') });
  }
  return out;
}

export function commandText(code: string): string {
  const all = lines(code);
  const first = all.find((x) => x.trim() !== '');
  let out: string[];
  if (first !== undefined && PROMPT.test(first)) {
    out = [];
    let continued = false;
    const pending: { marker: string; strip: boolean }[] = [];
    for (const l of all) {
      const top = pending[0];
      if (top) {
        out.push(l);
        const body = top.strip ? l.replace(/^\t+/, '') : l;
        if (body === top.marker) pending.shift();
        continued = false;
        continue;
      }
      if (PROMPT.test(l)) {
        const command = l.replace(PROMPT, '');
        out.push(command);
        continued = /\\\s*$/.test(l);
        pending.push(...heredocOps(command));
      } else if (continued) { out.push(l); continued = /\\\s*$/.test(l); }
    }
  } else out = all;
  while (out.length > 0 && out[out.length - 1]!.trim() === '') out.pop();
  while (out.length > 0 && out[0]!.trim() === '') out.shift();
  return out.join('\n');
}

// ---- Risk ----

export interface RiskSettings {
  /** Ids of built-in kinds the user turned off in Settings. */
  off: readonly string[];
  /** The user's own words: a command containing one asks (not case sensitive, spaces collapsed). */
  custom: readonly string[];
  /** Ask before every Run. */
  confirmAll: boolean;
}
export const DEFAULT_RISK: RiskSettings = { off: [], custom: [], confirmAll: false };

export interface Risk {
  /** Ids of the kinds matched (built-in ids, or `custom:<word>`). */
  ids: string[];
  /** Plain words for each match, in the order of `ids`. */
  reasons: string[];
}

const COMPILED = new Map<string, RegExp[]>();
function patternsOf(id: string, sources: readonly string[]): RegExp[] {
  let c = COMPILED.get(id);
  if (!c) { c = sources.map((s) => new RegExp(s)); COMPILED.set(id, c); }
  return c;
}

/** A `\`-continued command is one command for matching; the original text is what is shown and sent. */
const joinContinuations = (text: string): string => text.replace(/\\\n\s*/g, ' ');

const nonEmptyLines = (text: string): number => lines(text).filter((l) => l.trim() !== '').length;

const SHELL_WORD = /"([^"]*)"|'([^']*)'|(\S+)/g;
/** Words of one simple command, quotes removed. */
function words(segment: string): string[] {
  const out: string[] = [];
  for (const m of segment.matchAll(SHELL_WORD)) out.push(m[1] ?? m[2] ?? m[3] ?? '');
  return out;
}

const ALL_ARGS = new Set(['rm', 'rmdir', 'mkdir', 'touch', 'mv', 'truncate', 'unlink', 'shred']);
const LAST_ARG = new Set(['cp', 'ln', 'install', 'rsync', 'scp']);
const MODE_FIRST = new Set(['chmod', 'chown', 'chgrp']);

/** Is `path` outside `root`? `~`, `$HOME`, absolute paths elsewhere and `..` that climb out all are. Unknown variables are not judged. */
export function isOutside(path: string, root: string): boolean {
  const p = path.trim().replace(/^["']|["']$/g, '');
  if (p === '' || (RUN_SHELL.harmlessPaths as readonly string[]).includes(p)) return false;
  if (p === '~' || p.startsWith('~/') || /^\$\{?HOME\}?(\/|$)/.test(p)) return true;
  if (p.startsWith('/')) {
    const r = root.replace(/\/+$/, '');
    if (r === '') return true;
    const norm = resolveDots(p);
    return !(norm === r || norm.startsWith(r + '/'));
  }
  if (p.startsWith('$')) return false;
  // relative: a `..` that climbs out of the project folder
  let depth = 0;
  for (const part of p.split('/')) {
    if (part === '..') { depth--; if (depth < 0) return true; } else if (part !== '' && part !== '.') depth++;
  }
  return false;
}
function resolveDots(abs: string): string {
  const out: string[] = [];
  for (const part of abs.split('/')) { if (part === '..') out.pop(); else if (part !== '' && part !== '.') out.push(part); }
  return '/' + out.join('/');
}

/** Write targets a text names: redirections (`>`, `>>`, `tee`), and the path arguments of commands that change files. */
export function writeTargets(text: string): string[] {
  const out: string[] = [];
  for (const raw of joinContinuations(text).split('\n')) {
    for (const m of raw.matchAll(/(?:^|[^<>&0-9])(?:\d?>>?|&>>?)\s*([^\s;&|<>]+)/g)) out.push(m[1]!);
    for (const seg of raw.split(/&&|\|\||;|\|/)) {
      const w = words(seg);
      let i = 0;
      while (i < w.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]!) || w[i] === 'sudo' || w[i] === 'command' || w[i] === 'nohup' || w[i] === 'time')) i++;
      const cmd = w[i]?.split('/').pop() ?? '';
      const args = w.slice(i + 1);
      const operands = args.filter((a) => !a.startsWith('-') && !/^\d*>>?/.test(a) && !a.startsWith('>'));
      if (cmd === 'tee') out.push(...operands);
      else if (ALL_ARGS.has(cmd)) out.push(...operands);
      else if (LAST_ARG.has(cmd) && operands.length > 0) out.push(operands[operands.length - 1]!);
      else if (MODE_FIRST.has(cmd)) out.push(...operands.slice(1));
      else if (cmd === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a))) out.push(...operands.slice(1));
      else if (cmd === 'dd') for (const a of args) { const o = /^of=(.+)/.exec(a); if (o) out.push(o[1]!); }
    }
  }
  return out;
}

const squash = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Which built-in kinds and custom words this text matches, in the table's order. `root` is the project folder ('' = unknown: the outside check is skipped). */
export function assessRisk(text: string, root: string, s: RiskSettings = DEFAULT_RISK): Risk {
  const joined = joinContinuations(text);
  const risk: Risk = { ids: [], reasons: [] };
  for (const k of RUN_SHELL.risky) {
    if (s.off.includes(k.id)) continue;
    let hit = false;
    if (k.kind === 'long') hit = nonEmptyLines(text) > RUN_SHELL.maxLinesBeforeConfirm;
    else if (k.kind === 'outside') hit = root !== '' && writeTargets(text).some((t) => isOutside(t, root));
    else hit = patternsOf(k.id, k.patterns).some((re) => re.test(joined));
    if (hit) { risk.ids.push(k.id); risk.reasons.push(k.label); }
  }
  const flat = squash(joined);
  for (const w of s.custom) {
    const word = squash(w);
    if (word !== '' && flat.includes(word)) { risk.ids.push(`custom:${word}`); risk.reasons.push(`Contains “${w.trim()}”`); }
  }
  return risk;
}

// ---- What this session already confirmed ----

const confirmed = new Set<string>();
/** Kinds the user already said yes to in this run of the app (the confirm is asked once per kind). */
export const confirmedKinds = (): ReadonlySet<string> => confirmed;
export const rememberConfirmed = (ids: readonly string[]): void => { for (const id of ids) confirmed.add(id); };
export const forgetConfirmed = (): void => { confirmed.clear(); };

/** Must Run ask first? `confirmAll` always asks; otherwise only for a kind not yet confirmed this session. */
export function needsConfirm(risk: Risk, s: RiskSettings): boolean {
  if (s.confirmAll) return true;
  return risk.ids.some((id) => !confirmed.has(id));
}

// ---- Blocks of an answer ----

export interface AnswerBlock { lang: string | undefined; code: string }

/** The fenced code blocks of a Markdown answer, in order (a fence closes with the same or a longer run of the same mark). */
export function fencedBlocks(markdown: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const all = lines(markdown);
  for (let i = 0; i < all.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)[^\n]*$/.exec(all[i]!);
    if (!open) continue;
    const fence = open[1]!;
    const body: string[] = [];
    let j = i + 1;
    for (; j < all.length; j++) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(all[j]!);
      if (close && close[1]![0] === fence[0] && close[1]!.length >= fence.length) break;
      body.push(all[j]!);
    }
    if (j >= all.length) break; // an unclosed fence is still being written: not a block yet
    out.push({ lang: open[2] ? open[2] : undefined, code: body.join('\n') });
    i = j;
  }
  return out;
}

/** The last shell block of an answer (what ⌥⌘R runs), or null. */
export function lastShellBlock(markdown: string): AnswerBlock | null {
  const blocks = fencedBlocks(markdown).filter((b) => isShellBlock(b.lang, b.code));
  return blocks.at(-1) ?? null;
}

/** A stable key for a block in one project: feedback ("Sent to Terminal 2") and the key-driven confirm find their block by it. */
export function blockKey(projectId: string, code: string): string {
  let h: number = RUN_SHELL.hash.seed;
  for (let i = 0; i < code.length; i++) h = ((h << 5) + h + code.charCodeAt(i)) | 0;
  return `${projectId}:${(h >>> 0).toString(RUN_SHELL.hash.radix)}:${code.length}`;
}
