import { describeStopError, openCodeFailureOf, SEND_LATENCY, STOP_ERROR } from '#config';
import { firstErrorLine } from '@idx/protocol/tool-failure';
import { redactCliOutput } from '@idx/protocol/observability';
import { START_FAILURE, classifyStartFailure } from '@idx/protocol/config-start-failure';
import { plainFailure, serviceSaid } from '@idx/protocol/config-plain-failure';
/**
 * ticket 1350: what a person may read about a failure. A message that is a plain sentence is kept; anything that reads like a program talking to a
 * programmer (a stack line, an error code, JSON, an internal call name, a path inside the app, "undefined") is never shown: the caller's own
 * title already says what failed, and the fallback says the one thing that helps. The full message stays in the log and Diagnostics.
 */
export const PLAIN_ERROR_FALLBACK = 'Try again. If it keeps failing, Help ▸ Diagnostics has the details.';

/** Text that must never reach the screen. Kept in step with the live check (`scripts/live/state-check.mjs`, kind `raw`). */
export const RAW_ERROR_PATTERNS: readonly RegExp[] = [
  /\b(?:Type|Reference|Syntax|Range)?Error: /,
  /\bat (?:file:|node:|async |Object\.|\/|[\w$.]+ \()/, // a stack line
  /\bE(?:NOENT|ACCES|PERM|CONNREFUSED|CONNRESET|ADDRINUSE|TIMEDOUT|NOTFOUND|PIPE|EXIST|ISDIR|NOTDIR|NOSPC)\b/,
  /(?:^|\s)-32\d{3}\b/, // a JSON-RPC code
  /^Command failed: |^error: unknown (?:option|command|argument)\b/, // ticket 2017: a command line, not a sentence
  /SQLITE_[A-Z]+/,
  /^(?:fatal|error): /, // ticket 2017: a program's own line, whatever follows
  /\[object \w+\]/,
  /\bundefined\b/,
  /(?:^|[\s:(=])null(?:$|[\s,.)])/,
  /\bNaN\b/,
  /\{\s*"[\w-]+"\s*:/, // JSON
  /\b(?:session|project|profile|usage|schedule|host|git|files?|account|window|agent|outside|recall|compare|orch|review)\.[a-z][A-Za-z]+(?:\(|\b failed| timed out|: )/,
  /app\.asar|\/Contents\/(?:Resources|MacOS)\/|\/out\/(?:main|host|renderer)\/|node_modules\/|\/apps\/(?:host|desktop|renderer)\/|\.m?js:\d+(?::\d+)?/,
  /\bexpected (?:string|number|array|object|boolean)\b.*\b(?:to have|received)\b|-> at [\w.[\]]+|\bInvalid (?:input|option|type)\b/i, // a schema check's own words
  /Cannot read propert|is not a function|is not defined|Unexpected token|Maximum call stack/,
];

/**
 * A failed send's reason for a person: a schema check's own words ("Too big: expected string to have <=4000 characters -> at x") become one
 * plain sentence from config; the technical text goes to the console only. Anything else is returned as it came.
 */
export function plainSendFailure(text: string | null | undefined): string {
  if (!text) return '';
  if (!SCHEMA_TEXT.test(text)) return text;
  console.warn('send refused by the host:', text);
  return SEND_LATENCY.copy.refused;
}
const SCHEMA_TEXT = /\bexpected (?:string|number|array|object|boolean)\b.*\b(?:to have|received)\b|-> at [\w.[\]]+|\bInvalid (?:input|option|type)\b/i;

export const looksRaw = (text: string): boolean => RAW_ERROR_PATTERNS.some((re) => re.test(text));

/** A system error code a person can act on, in plain words (the code itself is never shown). */
export const ERROR_CODE_WORDS: Readonly<Record<string, string>> = {
  EACCES: 'That file or folder is not allowed for this app.',
  EPERM: 'That file or folder is not allowed for this app.',
  ENOENT: 'That file or folder is not there.',
  ENOSPC: 'The disk is full.',
  EEXIST: 'Something with that name is already there.',
  EISDIR: 'That is a folder, not a file.',
  ENOTDIR: 'Part of that path is not a folder.',
  ECONNREFUSED: 'The connection was refused.',
  ECONNRESET: 'The connection was cut.',
  ENOTFOUND: 'The network is off, or the address was not found.',
  ETIMEDOUT: 'It took too long to answer.',
};
const codeWords = (t: string): string | null => { const m = t.match(/\b(E[A-Z]{4,12})\b/); return m ? ERROR_CODE_WORDS[m[1]!] ?? null : null; };

/**
 * The message of `e` a person can read, or `fallback` when there is none. Drops Electron's IPC wrapper (ticket 58), every leading
 * "SomethingError: " and every line after the first (a stack).
 */
export function plainError(e: unknown, fallback: string = PLAIN_ERROR_FALLBACK): string {
  let t = e instanceof Error ? e.message : typeof e === 'string' ? e : e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : '';
  t = t.replace(/^Error invoking remote method '[^']*': /, '');
  const whole = t.replace(/^(?:(?:[A-Z][A-Za-z]*)?Error: )+/, '');
  t = (t.split('\n')[0] ?? '').trim();
  for (let i = 0; i < 3; i += 1) t = t.replace(/^(?:[A-Z][A-Za-z]*)?Error: /, '').trim();
  if (!t) return fallback;
  // ticket 2017: a failure of a known kind has its own sentence and next step (the whole text is read: git's reason is on its second line).
  const known = plainFailure(whole);
  if (known) return known;
  if (looksRaw(t)) return codeWords(t) ?? fallback;
  return t;
}

/**
 * ticket 1350: why a chat stopped, as a person reads it in a list, a card or the bell. A host sentence is kept; a CLI's raw output
 * ("…exited with code 1. stderr: TypeError: … at file:///…") becomes the plain start-failure title and reason it matches. The chat's own
 * failure card keeps the full text behind Details.
 */
export function plainStop(text: string | null | undefined): string {
  if (!text) return '';
  const named = openCodeFailureOf(text); // ticket 1906: already a plain sentence; the provider's words behind it are for Details
  if (named) return named.reason;
  if (/^(?:Error: )?(?:spawn \S+ ENOENT|Command failed: git\b)/.test(text)) return plainFailure(text) ?? STOP_ERROR.fallback; // the program or git's reason is named
  if (/^fatal: /.test(text)) return plainFailure(text) ?? STOP_ERROR.fallback; // ticket 2017: git's own line, never a start failure
  if (!looksRaw(text) && !/\bstderr:/.test(text)) return plainFailure(text) ?? text;
  const service = serviceSaid(text); // ticket 2017: the words before the status number
  if (service) return service;
  // ticket 1899: the reason the chat's own card gives; "Could not start" is only for a failure that has no name there.
  const { reason } = describeStopError(text);
  if (reason !== STOP_ERROR.fallback && !looksRaw(reason) && !/\bstderr:/.test(reason)) return reason; // ticket 2003: a reason that is the launch output again is not plain
  const kind = classifyStartFailure(text);
  const k = START_FAILURE.kinds[kind];
  // ticket 2047: where the app has no name for it, the agent's own first error line says more than "it closed".
  const said = kind === 'exited' || kind === 'unknown' ? errorLineOf(text) : '';
  return `${k.title}. ${said || k.reason}`;
}

/** ticket 2047: the first error line a stopped agent printed, as a person may read it. Empty when it printed none, or only program talk (that stays behind Details). */
export function errorLineOf(raw: string): string {
  const line = firstErrorLine(redactCliOutput(raw));
  // The label in front is dropped as "Error: " is everywhere: the card already says that it failed.
  const said = line === null ? '' : plainError(line.replace(/^\[?(?:error|fatal|panic)\]?:?\s+/i, ''), '');
  if (said === '') return '';
  const cut = said.length > ERROR_LINE_MAX ? `${said.slice(0, ERROR_LINE_MAX - 1).trimEnd()}\u2026` : said;
  return /[.!?\u2026]$/.test(cut) ? cut : `${cut}.`;
}
const ERROR_LINE_MAX = 200;

/** ticket 1350: a line from the host or a CLI shown as is, unless it reads raw: then the plain next step. Empty stays empty. */
export function plainText(t: string | null | undefined, fallback: string = PLAIN_ERROR_FALLBACK): string {
  if (!t) return '';
  const known = plainFailure(t);
  if (known) return known;
  if (!looksRaw(t)) return forPeople(t);
  // ticket 2017: a sentence with a program's output under it keeps the sentence ("The commit hook failed."): only the output goes.
  const first = (t.split('\n')[0] ?? '').trim();
  if (first !== t.trim() && /[.?!]$/.test(first) && !looksRaw(first)) return forPeople(first);
  return codeWords(t) ?? fallback;
}

/** ticket 2017: true when a line must be reworded before a person reads it (a failure of a known kind, or program talk). */
export const needsPlainWords = (text: string): boolean => plainFailure(text) !== null || looksRaw(text);

/** ticket 2006: a sentence on a page for people: no backticks around a command, and no long file path (its last part says which). */
export const forPeople = (t: string): string => t.replace(/`/g, '').replace(/(?<=^|[\s('"])\/(?:[^\s\/'"()]+\/)+([^\s\/'"()]+)/g, '$1');
