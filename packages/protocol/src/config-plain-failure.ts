/**
 * ticket 2017: a failure a program worded for a programmer, as a person reads it: what happened and the one next step. One table for the
 * Mac and the iPhone, so both say the same thing.
 *
 * Only the FIRST line is read, and only from its start, in the machine's own form. So a sentence the app wrote is never replaced by what
 * a program printed under it, and a chat or ticket title that mentions ECONNRESET or starts with "503" stays as it is. The one exception
 * is "Command failed: git …", whose reason is on a later line. The raw text stays in the log and behind Details.
 */
export const PLAIN_FAILURE = {
  network: 'Could not reach the service. Check the internet, then try again.',
  certificate: 'The secure connection was refused. Check the network or proxy, then try again.',
  busy: 'The service is busy or down. Try again in a minute.',
  cut: 'The connection closed before it finished. Try again.',
  slow: 'It took too long to answer. Try again.',
  stopped: 'It was stopped before it finished. Try again.',
  engine: 'The app’s engine is not running. Wait a moment, or restart the app.',
  crashed: 'The agent stopped unexpectedly. Try again.',
  versions: 'The app and its engine do not match. Update or restart the app.',
  locked: 'The app’s data is busy. Try again in a moment.',
  inside: 'Something went wrong inside the app. Try again.',
  notGit: 'This folder is not a git project.',
  gitIdentity: 'Git does not know your name and email. Set them, then try again.',
  gitFailed: 'Git could not finish that. Nothing more was changed.',
  /** A failed git command whose reason reads plainly: git's reason, said to be git's. */
  git: (reason: string) => `Git said: ${reason}`,
} as const;

type Kind = Exclude<keyof typeof PLAIN_FAILURE, 'git'>;

const RULES: readonly (readonly [RegExp, Kind])[] = [
  [/^(?:Author identity unknown|\*\*\* Please tell me who you are|unable to auto-detect email address)/i, 'gitIdentity'],
  [/^not a git repository\b/i, 'notGit'],
  [/^(?:self[- ]signed certificate\b|unable to verify the first certificate|certificate has expired|CERT_HAS_EXPIRED\b|request to \S+ failed, reason: .*certificate)/i, 'certificate'],
  [/^(?:fetch failed\.?$|(?:getaddrinfo|connect) E(?:NOTFOUND|AI_AGAIN|CONNREFUSED|NETUNREACH|HOSTUNREACH)\b|request to \S+ failed, reason: .*\bE(?:NOTFOUND|AI_AGAIN|CONNREFUSED)\b|unable to access .*(?:Could not resolve host|Failed to connect|Connection timed out))/i, 'network'],
  [/^(?:API Error: )?5\d\d(?:$| \{| (?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out|[Oo]verloaded))|^(?:API Error: )?\{?.*"type":\s*"overloaded_error"|^Request failed with status code 5\d\d\b|^HTTP(?:\/[\d.]+)? 5\d\d\b/, 'busy'],
  [/^(?:socket hang up$|Connection closed\.?$|stream disconnected before completion|write (?:after end|EPIPE)\b|(?:read )?ECONNRESET\b)/i, 'cut'],
  [/^(?:Request timed out\.?$|(?:(?:connect|read) )?ETIMEDOUT\b)/i, 'slow'],
  [/^(?:This|The) operation was aborted\.?$/i, 'stopped'],
  [/^Host is not running\.?$/i, 'engine'],
  [/^(?:[\w ]{1,30}: )?(?:(?:(?:Claude Code|The) )?[Pp]rocess|[Aa]gent) exited(?: with code \d+| \(code \d+\))|^panic: /, 'crashed'],
  [/^(?:Unknown method|Method not found)\b/i, 'versions'],
  [/^(?:SQLITE_BUSY\b|(?:SqliteError: )?database is locked\b)/i, 'locked'],
  [/^(?:Internal error\.?$|(?:MCP error )?-32603\b)/i, 'inside'],
];

/** The prefixes a program puts before its own reason: "TypeError: ", "error: ", "fatal: ". */
const PREFIX = /^(?:(?:[A-Z][A-Za-z]*)?Error: |error: |fatal: )+/;
/** A git reason that is still program talk or a private place on the disk. */
const GIT_RAW = /[{}]|\bE[A-Z]{4,}\b|Error: |\/Users\/|\/home\/|\/private\/|Application Support/;

function known(line: string): Kind | null {
  const l = line.trim().replace(PREFIX, '');
  return RULES.find(([re]) => re.test(l))?.[1] ?? null;
}

/** "Command failed: git …": the reason is git's "fatal:" or "error:" line under it. */
function gitSaid(lines: readonly string[]): string {
  for (const line of lines) {
    const kind = known(line);
    if (kind) return PLAIN_FAILURE[kind];
  }
  const said = lines.map((l) => /^(?:fatal|error): (.+)/.exec(l.trim())?.[1]).find((l) => l !== undefined);
  const reason = said?.replace(/ \([^)]*\)/g, '').replace(/:\s*\.git$/, '').trim() ?? '';
  return reason && reason.length <= 160 && !GIT_RAW.test(reason) ? PLAIN_FAILURE.git(reason) : PLAIN_FAILURE.gitFailed;
}

/** The plain sentence for a failure text of a known kind, or null: the caller's own words (or its fallback) stand. */
export function plainFailure(raw: string): string | null {
  const [first = '', ...rest] = raw.trim().split('\n');
  if (/^(?:Error: )?Command failed: git\b/.test(first)) return gitSaid(rest);
  const kind = known(first);
  return kind ? PLAIN_FAILURE[kind] : null;
}

/**
 * For a stopped chat's card (both devices): `described` is what the stop rules said. Where they could only repeat the program's line
 * (no detail) or say nothing (the fallback), a known kind of failure gets its own sentence, and the line moves behind Details.
 */
export function withPlainFailure<T extends { reason: string; detail: string | null }>(raw: string, described: T, fallback: string): T {
  if (described.detail !== null && described.reason !== fallback) return described;
  const known = plainFailure(raw);
  return known ? { ...described, reason: known, detail: raw.trim() } : described;
}
