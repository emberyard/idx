import { START_FAILURE, classifyStartFailure } from '@idx/protocol/config-start-failure';
/**
 * ticket 1350: what a person may read about a failure. A message that is a plain sentence is kept; anything that reads like a program talking to a
 * programmer (a stack line, an error code, JSON, an internal call name, a path inside the app, "undefined") is never shown: the caller's own
 * title already says what failed, and the fallback says the one thing that helps. The full message stays in the log and Diagnostics.
 */
export const PLAIN_ERROR_FALLBACK = 'Try again. If it keeps failing, Settings › Diagnostics has the details.';

/** Text that must never reach the screen. Kept in step with the live check (`scripts/live/state-check.mjs`, kind `raw`). */
export const RAW_ERROR_PATTERNS: readonly RegExp[] = [
  /\b(?:Type|Reference|Syntax|Range)?Error: /,
  /\bat (?:file:|node:|async |Object\.|\/|[\w$.]+ \()/, // a stack line
  /\bE(?:NOENT|ACCES|PERM|CONNREFUSED|CONNRESET|ADDRINUSE|TIMEDOUT|NOTFOUND|PIPE|EXIST|ISDIR|NOTDIR)\b/,
  /(?:^|\s)-32\d{3}\b/, // a JSON-RPC code
  /SQLITE_[A-Z]+/,
  /\[object \w+\]/,
  /\bundefined\b/,
  /(?:^|[\s:(=])null(?:$|[\s,.)])/,
  /\bNaN\b/,
  /\{\s*"[\w-]+"\s*:/, // JSON
  /\b(?:session|project|profile|usage|schedule|host|git|files?|account|window|agent|outside|recall|compare|orch|review)\.[a-z][A-Za-z]+(?:\(|\b failed| timed out|: )/,
  /app\.asar|\/Contents\/(?:Resources|MacOS)\/|\/out\/(?:main|host|renderer)\/|node_modules\/|\/apps\/(?:host|desktop|renderer)\/|\.m?js:\d+(?::\d+)?/,
  /Cannot read propert|is not a function|is not defined|Unexpected token|Maximum call stack/,
];

export const looksRaw = (text: string): boolean => RAW_ERROR_PATTERNS.some((re) => re.test(text));

/**
 * The message of `e` a person can read, or `fallback` when there is none. Drops Electron's IPC wrapper (ticket 58), every leading
 * "SomethingError: " and every line after the first (a stack).
 */
export function plainError(e: unknown, fallback: string = PLAIN_ERROR_FALLBACK): string {
  let t = e instanceof Error ? e.message : typeof e === 'string' ? e : e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : '';
  t = t.replace(/^Error invoking remote method '[^']*': /, '');
  t = (t.split('\n')[0] ?? '').trim();
  for (let i = 0; i < 3; i += 1) t = t.replace(/^(?:[A-Z][A-Za-z]*)?Error: /, '').trim();
  if (!t || looksRaw(t)) return fallback;
  return t;
}

/**
 * ticket 1350: why a chat stopped, as a person reads it in a list, a card or the bell. A host sentence is kept; a CLI's raw output
 * ("…exited with code 1. stderr: TypeError: … at file:///…") becomes the plain start-failure title and reason it matches. The chat's own
 * failure card keeps the full text behind Details.
 */
export function plainStop(text: string | null | undefined): string {
  if (!text) return '';
  if (!looksRaw(text) && !/\bstderr:/.test(text)) return text;
  const k = START_FAILURE.kinds[classifyStartFailure(text)];
  return `${k.title}. ${k.reason}`;
}

/** ticket 1350: a line from the host or a CLI shown as is, unless it reads raw: then the plain next step. Empty stays empty. */
export const plainText = (t: string | null | undefined, fallback: string = PLAIN_ERROR_FALLBACK): string => (!t ? '' : looksRaw(t) ? fallback : t);
