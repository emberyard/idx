/**
 * ticket 2017: a failure a program worded for a programmer, as a person reads it: what happened and the one next step. One table for the
 * Mac and the iPhone, so both say the same thing. Every rule matches the machine's own form, never a sentence the app wrote itself
 * ("Sign in timed out. Try again." stays as it is). The raw text stays in the log and behind Details.
 */
export const PLAIN_FAILURE = {
  network: 'Could not reach the service. Check the internet, then try again.',
  certificate: 'The secure connection was refused. Check the network or proxy, then try again.',
  busy: 'The service is busy or down. Try again in a minute.',
  cut: 'The connection closed before it finished. Try again.',
  slow: 'It took too long to answer. Try again.',
  stopped: 'It was stopped before it finished. Try again.',
  engine: 'The app’s engine is not running. Restart the app.',
  crashed: 'The agent stopped unexpectedly. Try again.',
  versions: 'The app and its engine do not match. Update or restart the app.',
  locked: 'The app’s data is busy. Try again in a moment.',
  inside: 'Something went wrong inside the app. Try again.',
  notGit: 'This folder is not a git project.',
  gitIdentity: 'Git does not know your name and email. Set them, then try again.',
  /** A git line with no sentence of its own: git's reason, said to be git's. */
  git: (reason: string) => `Git said: ${reason}`,
} as const;

type Kind = Exclude<keyof typeof PLAIN_FAILURE, 'git'>;

const RULES: readonly (readonly [RegExp, Kind])[] = [
  [/unable to auto-detect email address|Please tell me who you are/i, 'gitIdentity'],
  [/^(?:fatal: )?not a git repository\b/im, 'notGit'],
  [/self[- ]signed certificate|certificate in certificate chain|unable to verify the first certificate|CERT_HAS_EXPIRED/i, 'certificate'],
  [/^(?:TypeError: )?fetch failed\.?$|\bgetaddrinfo\b|\bE(?:NOTFOUND|AI_AGAIN|CONNREFUSED|NETUNREACH|HOSTUNREACH)\b/i, 'network'],
  [/^(?:API Error: )?5\d\d\b|status(?: code)?:? 5\d\d\b|^HTTP\/?[\d.]* 5\d\d\b|\boverloaded_error\b/i, 'busy'],
  [/^socket hang up$|^Connection closed\.?$|stream disconnected before completion|\bwrite (?:after end|EPIPE)\b|\bECONNRESET\b/i, 'cut'],
  [/^Request timed out\.?$|\bETIMEDOUT\b/i, 'slow'],
  [/^(?:AbortError: )?(?:This|The) operation was aborted\.?$/i, 'stopped'],
  [/^Host is not running\.?$/i, 'engine'],
  [/(?:^|: )(?:(?:Claude Code|the)? ?process|agent) exited(?: with code \d+| \(code \d+\))|^panic: |: panic: /im, 'crashed'],
  [/^(?:Unknown method|Method not found)\b/i, 'versions'],
  [/\bSQLITE_BUSY\b|^database is locked\b/i, 'locked'],
  [/^Internal error\.?$|(?:^|\s)-32603\b/i, 'inside'],
];

/** The plain sentence for a failure text of a known kind, or null: the caller's own words (or its fallback) stand. */
export function plainFailure(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  for (const [re, kind] of RULES) if (re.test(t)) return PLAIN_FAILURE[kind];
  const git = /^(?:Command failed: git[^\n]*\n)?(?:fatal|error): (?!unexpected)([^\n]{1,160})/.exec(t);
  return git ? PLAIN_FAILURE.git(git[1]!.replace(/ \([^)]*\)/g, '').replace(/:\s*\.git$/, '')) : null;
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
