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
  engine: 'The app is not answering. Wait a moment, or restart the app.',
  crashed: 'The agent stopped unexpectedly. Try again.',
  versions: 'Two versions of the app are running together. Update or restart the app.',
  locked: 'The app’s data is busy. Try again in a moment.',
  inside: 'Something went wrong inside the app. Try again.',
  notGit: 'This folder is not a git project.',
  gitIdentity: 'Git does not know your name and email. Set them, then try again.',
  gitFailed: 'Git could not finish that. Check the folder, then try again.',
  branchExists: 'There is already a branch with that name. Pick another name.',
  branchInUse: 'That branch is open in another folder. Pick another branch, or close it there.',
  inTheWay: 'Unsaved changes in that folder are in the way. Commit them or move them aside, then try again.',
  gitBusy: 'Git is busy in this folder, or left a lock file behind. Wait a moment, then try again.',
  denied: 'The app is not allowed to write there. Check the folder’s permissions, then try again.',
  diskFull: 'The disk is full. Free some space, then try again.',
  exists: 'Something with that name is already there. Pick another name.',
  remoteRefused: 'Git could not get into the remote repository. Check its address and your access, then try again.',
  behind: 'The remote branch has newer commits. Pull them, then push again.',
  pushRefused: 'The remote refused the push. Check the branch’s rules there.',
  signedOut: 'The account is not signed in, or its key was refused. Sign in again on the Mac, in Settings > Agents and accounts.',
  noModel: 'The account is not allowed to use this model. Pick another model.',
  refused: 'The model service refused the request. Try another model, or start a new chat.',
  rateLimit: 'Too many requests: the account hit a rate limit. Wait a minute, then try again.',
  noCredit: 'The account is out of credit. Add credit with the model service, or use another account.',
  usageLimit: 'The account reached a usage limit. Wait for it to reset, or use another account.',
  forbidden: 'The model service did not allow this request. Check the account on the Mac, in Settings > Agents and accounts.',
  damaged: 'A data file is damaged. Restart the app: it checks its own data and offers a backup.',
  /** A command that is not on the Mac: it is named, and only an agent's own program is fixed in Settings. */
  notFound: (name: string) => (AGENT_PROGRAMS.has(name) ? `“${name}” was not found on the Mac. Check it there, in Settings > Agents and accounts.` : `“${name}” was not found on the Mac. Install it there, then try again.`),
  /** The same error from starting a program also happens when its folder is gone, so both are said. */
  notStarted: (name: string) => (AGENT_PROGRAMS.has(name) ? PLAIN_FAILURE.notFound(name) : `Could not start “${name}” on the Mac. Check that it is installed and the folder is still there, then try again.`),
  /** A failed git command whose reason reads plainly: git's reason, said to be git's. */
  git: (reason: string) => `Git said: ${reason}`,
} as const;

const AGENT_PROGRAMS: ReadonlySet<string> = new Set(['claude', 'gemini', 'grok', 'agy', 'cursor-agent', 'codex', 'opencode']);

type Kind = Exclude<keyof typeof PLAIN_FAILURE, 'git' | 'notFound' | 'notStarted'>;

/** What a model service says in words: more exact than its status number. */
const SERVICE_WORDS: readonly (readonly [RegExp, Kind])[] = [
  [/^API Error\b.*(?:\/login\b|token (?:has been |was |has )?(?:revoked|expired)|invalid (?:api|x-api)[- ]key)/i, 'signedOut'],
  [/^API Error\b.*credit balance/i, 'noCredit'],
  [/^API Error\b.*\b(?:usage|weekly|daily|monthly|session|5-hour) limit/i, 'usageLimit'],
];

/** For the stop rules, which read the status number: the truer sentence when the words say more (a revoked sign-in is a 403). */
export function serviceSaid(text: string): string | null {
  const line = (text.split('\n')[0] ?? '').trim().replace(PREFIX, '');
  const kind = SERVICE_WORDS.find(([re]) => re.test(line))?.[1] ?? (/^API Error:? 403\b(?!.*\bmodel\b)/.test(line) ? 'forbidden' : undefined);
  return kind ? PLAIN_FAILURE[kind] : null;
}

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
  ...SERVICE_WORDS,
  // A bare number starts plenty of sentences ("401 users were migrated."): it needs "API Error", the status words or the service's JSON.
  [/^API Error:? 401\b|^401 (?:\{|Unauthorized(?:$|[.:{]))|^(?:API Error:? [^{]*)?\{.*"type":\s*"authentication_error"|^(?:Request failed with status code|HTTP(?:\/[\d.]+)?) 401\b/, 'signedOut'],
  [/^API Error:? 403\b.*\bmodel\b/i, 'noModel'],
  [/^API Error:? 403\b/, 'forbidden'],
  [/^API Error:? 400\b/, 'refused'],
  [/^API Error:? 429\b|^429 (?:\{|Too Many Requests(?:$|[.:{]))|^(?:API Error:? [^{]*)?\{.*"type":\s*"rate_limit_error"|^(?:Request failed with status code|HTTP(?:\/[\d.]+)?) 429\b/, 'rateLimit'],
  [/^(?:SqliteError: )?(?:database disk image is malformed|file is not a database)\b/i, 'damaged'],
];

/** git's own reasons. Read only after "fatal: " or "error: " (or in a publickey refusal), so an app sentence or a title is never matched. */
const GIT_RULES: readonly (readonly [RegExp, Kind])[] = [
  [/^a branch named .+ already exists/i, 'branchExists'],
  [/^'.+' is already (?:checked out|used by worktree) at /, 'branchInUse'],
  [/^(?:Your local changes to the following files|The following untracked working tree files) would be (?:overwritten|removed)/, 'inTheWay'],
  [/^Unable to create '.+\.lock': File exists/i, 'gitBusy'],
  [/^unable to access .*(?:returned error: 40[13]\b|Authentication failed)/, 'remoteRefused'],
  [/: Permission denied\.?$/, 'denied'],
  [/: No space left on device/, 'diskFull'],
  [/^(?:Authentication failed\b|could not read (?:Username|Password)\b|Could not read from remote repository)/, 'remoteRefused'],
  [/^'.+' already exists\b/, 'exists'],
];
/** A first line that only git writes: the reason may then be on any line under it. */
const GIT_OUTPUT = /^(?:(?:fatal|error|hint|remote): |To \S+$|Preparing worktree \(|Cloning into '|\S+@\S+: Permission denied \(publickey)/;

/** The prefixes a program puts before its own reason: "TypeError: ", "error: ", "fatal: ". */
const PREFIX = /^(?:(?:[A-Z][A-Za-z]*)?Error: |error: |fatal: )+/;
/** A git reason that is still program talk or a private place on the disk. */
const GIT_RAW = /[{}]|\bE[A-Z]{4,}\b|Error: |\/Users\/|\/home\/|\/private\/|Application Support/;

const NOT_FOUND = /^(?:(?:zsh|bash|sh): )?(?:command not found: ([\w.-]+)|([\w.-]+): command not found)$/;
const NOT_STARTED = /^spawn (?:\S*\/)?([\w.-]+) ENOENT$/;

/** The sentence for this one line, when it is a known kind. */
function known(line: string): string | null {
  const l = line.trim().replace(PREFIX, '');
  const missing = NOT_FOUND.exec(l);
  if (missing) return PLAIN_FAILURE.notFound(missing[1] ?? missing[2]!);
  const unstarted = NOT_STARTED.exec(l);
  if (unstarted) return PLAIN_FAILURE.notStarted(unstarted[1]!);
  const kind = RULES.find(([re]) => re.test(l))?.[1];
  return kind ? PLAIN_FAILURE[kind] : null;
}

/** git's reason in these lines, as a sentence, when one of them is known. */
function gitKind(lines: readonly string[]): string | null {
  if (lines.some((l) => /^ ! \[rejected\].*\((?:fetch first|non-fast-forward)\)/.test(l))) return PLAIN_FAILURE.behind;
  for (const line of lines) {
    const own = /^(?:fatal|error): (.+)/.exec(line.trim())?.[1];
    if (own === undefined) continue;
    const rule = GIT_RULES.find(([re]) => re.test(own))?.[1];
    const said = rule ? PLAIN_FAILURE[rule] : line.trim().startsWith('fatal:') ? known(own) : null; // a hook prints "error:" too
    if (said) return said;
  }
  return lines.some((l) => /^error: failed to push some refs\b/.test(l)) ? PLAIN_FAILURE.pushRefused : null;
}

/** "Command failed: git …": the reason is git's "fatal:" or "error:" line under it. What a hook printed is not git's reason. */
function gitSaid(lines: readonly string[]): string {
  const kind = gitKind(lines);
  if (kind) return kind;
  const said = lines.map((l) => /^fatal: (.+)/.exec(l.trim())?.[1]).find((l) => l !== undefined);
  const reason = said?.replace(/ \([^)]*\)/g, '').replace(/:\s*\.git$/, '').trim() ?? '';
  return reason && reason.length <= 160 && !GIT_RAW.test(reason) ? PLAIN_FAILURE.git(reason) : PLAIN_FAILURE.gitFailed;
}

/** The plain sentence for a failure text of a known kind, or null: the caller's own words (or its fallback) stand. */
export function plainFailure(raw: string): string | null {
  const lines = raw.trim().split('\n');
  const [first = '', ...rest] = lines;
  if (/^(?:Error: )?Command failed: git\b/.test(first)) return gitSaid(rest);
  if (GIT_OUTPUT.test(first)) {
    return gitKind(lines) ?? known(first);
  }
  const own = known(first);
  if (own) return own;
  // The app's own sentence with git's reason behind it ("Could not bring the changes in. … fatal: …", "Git could not commit:\nfatal: …"):
  // the sentence stays and git's line is put in plain words. A reason nobody knows is left to the caller.
  const joined = /^(.*?[.!?]) ((?:fatal|error): .*)$/.exec(first);
  const sentence = joined?.[1] ?? (first.endsWith(':') && /^(?:fatal|error): /.test(rest[0] ?? '') ? `${first.slice(0, -1)}.` : null);
  if (sentence === null) return null;
  const why = gitKind(joined ? [joined[2]!, ...rest] : rest);
  return why ? `${sentence} ${why}` : null;
}

/**
 * For a stopped chat's card (both devices): `described` is what the stop rules said. Where they could only repeat the program's line
 * (no detail) or say nothing (the fallback), a known kind of failure gets its own sentence, and the line moves behind Details.
 */
export function withPlainFailure<T extends { reason: string; detail: string | null }>(raw: string, described: T, fallback: string): T {
  // The stop rules read the status number; what the service says in words is truer ("token revoked" comes as a 403).
  const said = serviceSaid(raw.trim());
  if (said) return { ...described, reason: said, detail: raw.trim() };
  if (described.detail !== null && described.reason !== fallback) return described;
  const known = plainFailure(raw);
  return known ? { ...described, reason: known, detail: raw.trim() } : described;
}

/** A failed action's notice: its title names what failed; the reason is the body. */
export const FAIL_TITLE = {
  sendAgain: 'Couldn’t send it again',
  putBack: 'Couldn’t put the changes back',
  fork: 'Couldn’t fork this chat',
  setup: 'Couldn’t save the setup command',
  removeCopy: 'Couldn’t remove the copy',
  rewind: 'Couldn’t start over from here',
  saveLesson: 'Couldn’t save the lesson',
  copyLessons: 'Couldn’t copy the lessons',
  sendFailure: 'Couldn’t send the failure to the agent',
  allowPush: 'Couldn’t let the agent push',
  snooze: 'Couldn’t snooze the chat',
  putAway: 'Couldn’t put the chat away',
  lessons: 'Couldn’t load the lessons.',
} as const;
