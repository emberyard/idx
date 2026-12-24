import { CLI_MARKUP, INTERRUPT, SHELL_MODE } from './config.js';

/**
 * IDX-144: what a user-role transcript row really is. Claude Code writes its own bookkeeping as user rows wrapped in
 * XML-ish tags (a slash command echo, its output, `!` bash mode, `#` memory, injected context). Shared by the host
 * (transcript read-back) and the renderer (rows stored by older versions), so both read a row the same way.
 */
export type CliRow =
  /** The user's own words (injected `<system-reminder>` blocks removed). */
  | { kind: 'prompt'; text: string }
  /** A slash command the user ran, as typed: "/model opus". */
  | { kind: 'command'; text: string }
  /** CLI output worth a calm system line (local command output, `!` bash, `#` memory). */
  | { kind: 'notice'; title: string; detail?: string | undefined; tone: 'info' | 'error' }
  /** IDX-221: the CLI's "[Request interrupted by user]" note: the user stopped a turn. */
  | { kind: 'interrupt' }
  /** Bookkeeping with nothing to show (the local-command caveat, /compact's "Compacted", empty output, context). */
  | { kind: 'hidden' };

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]|\u001b\][^\u0007]*\u0007/g;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const HIDDEN_TAG = SHELL_MODE.contextTag;
const HIDDEN_EDGES = new RegExp(`</?${HIDDEN_TAG}(?:\\s[^>]*)?>`, 'g');
const HIDDEN_AHEAD = new RegExp(`^(?:\\s*<${HIDDEN_TAG}>[\\s\\S]*?</${HIDDEN_TAG}>)+\\s*`);

/** IDX-1935: everything an agent reads ahead of the person's words, as ONE hidden block, so a read-back of its store can take it off again. */
export const hiddenContext = (context: string): string => `<${HIDDEN_TAG}>\n${context.replace(HIDDEN_EDGES, '').trim()}\n</${HIDDEN_TAG}>`;

/** A stored prompt without the hidden block(s) in front of it. Only the front is touched: the person's own words stay whole. */
export const withoutHiddenContext = (text: string): string => text.replace(HIDDEN_AHEAD, '');

/** The text inside the first `<tag>…</tag>` (attributes allowed), or null when the tag is absent. */
export function tagText(text: string, tag: string): string | null {
  const m = new RegExp(`<${esc(tag)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(tag)}>`).exec(text);
  return m ? m[1]! : null;
}

const stripTag = (text: string, tag: string) => text.replace(new RegExp(`<${esc(tag)}(?:\\s[^>]*)?>[\\s\\S]*?</${esc(tag)}>`, 'g'), '');
const clean = (s: string) => s.replace(ANSI, '').trim();
/** IDX-1495: the CLI writes inline code in its output as markdown (`name`); a notice line is plain text, so the backticks go. */
const plainTicks = (s: string) => s.replace(/(`+)([^`]+?)\1/g, '$2');

function outputNotice(out: string, error: boolean): CliRow {
  const text = clean(out);
  if ((CLI_MARKUP.emptyOutput as readonly string[]).includes(text)) return { kind: 'hidden' };
  if (!error && CLI_MARKUP.compactOutput.test(text)) return { kind: 'hidden' };
  const first = plainTicks(text.split('\n')[0]!.trim());
  const title = first.length > CLI_MARKUP.titleMaxChars ? `${first.slice(0, CLI_MARKUP.titleMaxChars - 1)}…` : first;
  return { kind: 'notice', title, ...(plainTicks(text) !== title ? { detail: text } : {}), tone: error ? 'error' : 'info' };
}

/** What a user-role row's text is (see CliRow). Plain prompts come back unchanged. */
export function classifyUserText(raw: string): CliRow {
  const text = raw;
  if (INTERRUPT.cliNote.test(text)) return { kind: 'interrupt' };
  if (!text.includes('<')) return { kind: 'prompt', text };
  if (tagText(text, CLI_MARKUP.localCaveat) !== null) return { kind: 'hidden' };
  const name = tagText(text, CLI_MARKUP.command.name);
  if (name !== null) {
    const args = clean(tagText(text, CLI_MARKUP.command.args) ?? '');
    const cmd = clean(name);
    return { kind: 'command', text: args ? `${cmd} ${args}` : cmd };
  }
  const stdout = tagText(text, CLI_MARKUP.localStdout);
  const stderr = tagText(text, CLI_MARKUP.localStderr);
  if (stdout !== null || stderr !== null) {
    // Like the CLI: stdout when it says something, else stderr (an error).
    if (stdout !== null && clean(stdout) && !(CLI_MARKUP.emptyOutput as readonly string[]).includes(clean(stdout))) return outputNotice(stdout, false);
    return stderr !== null && clean(stderr) ? outputNotice(stderr, true) : { kind: 'hidden' };
  }
  const bash = tagText(text, CLI_MARKUP.bash.input);
  if (bash !== null) return { kind: 'notice', title: CLI_MARKUP.copy.bashRan(clean(bash)), tone: 'info' };
  const bashOut = tagText(text, CLI_MARKUP.bash.stdout);
  const bashErr = tagText(text, CLI_MARKUP.bash.stderr);
  if (bashOut !== null || bashErr !== null) {
    const out = clean(bashOut ?? '');
    const err = clean(bashErr ?? '');
    if (!out && !err) return { kind: 'hidden' };
    return outputNotice(out || err, !out && !!err);
  }
  const memory = tagText(text, CLI_MARKUP.memoryInput);
  if (memory !== null) return { kind: 'notice', title: CLI_MARKUP.copy.memorySaved, detail: clean(memory), tone: 'info' };
  let rest = text;
  for (const tag of CLI_MARKUP.hidden) rest = stripTag(rest, tag);
  const left = rest.trim();
  if (!left) return { kind: 'hidden' };
  return { kind: 'prompt', text: left === text.trim() ? text : left };
}
