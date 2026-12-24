import { PRODUCT_NAME } from './config.js';
import { redactCliOutput } from './observability.js';

/**
 * IDX-531: every start or resume failure screen reads its words from this one table. A new table in its own file
 * (not config.ts) so work on other CLIs' strings does not collide with it. Browser-safe: no node built-ins.
 */

/** What went wrong, in the few ways a start can fail. Everything unrecognised is `unknown`. */
export type StartFailureKind = 'other-sign-in' | 'no-copy' | 'hung' | 'garbage' | 'silent-exit' | 'no-model' | 'cli-missing' | 'not-signed-in' | 'trust' | 'resume-failed' | 'network' | 'exited' | 'ended' | 'unknown';

/** What "Fix it here" does for a kind: `none` hides the button. */
export type StartFailureFix = 'continue-sign-in' | 'project-folder' | 'model' | 'install' | 'sign-in' | 'trust' | 'start-over' | 'update' | 'none';

/**
 * ticket 1865: Claude Code 2.1.341+ refuses to continue a conversation that was started under another sign-in (the person signed in again
 * with another login, so the app's account id did not change). The words are from the 2.1.354 binary. The one exit resumes the chat once
 * with `--allow-account-switch` and sends the message that was not sent, once.
 */
export const SIGN_IN_SWITCH = {
  refused: /session belongs to another account|add --allow-account-switch/i,
  /** The CLI's refusal when it is a whole reply row: only this exact text, alone, leaves a turn counted as not run. */
  row: /^This session belongs to another account, so nothing was sent\. Send a message to choose which account to use\.$/,
  title: 'This chat was started on another sign-in',
  reason: 'The agent sent nothing, because this conversation began under a different login than the one this account has now.',
  button: 'Continue on this sign-in',
  hint: 'Carries the same conversation on with the current login and sends your message once.',
  failed: "Couldn't continue on this sign-in",
} as const;

export const START_FAILURE = {
  /** Message text -> kind, first match wins. The host's own words (a `conflict` message, a spawn error, the CLI's refusal). */
  patterns: [
    // ticket 1865: first, because the CLI's refusal can arrive as output the start could not read.
    { kind: 'other-sign-in', re: SIGN_IN_SWITCH.refused },
    // IDX-551: the host's own sentences (see `describeStartProblem`) come first; a sample of the CLI's output must not steer them.
    // A chat that wanted its own copy of the project and could not have one: never started in the shared folder by itself.
    { kind: 'no-copy', re: /own copy of the project could not be made/i },
    { kind: 'hung', re: /did not answer within \d+ seconds/i },
    { kind: 'garbage', re: /printed something IDX could not read/i },
    { kind: 'silent-exit', re: /closed right away without printing anything/i },
    { kind: 'no-model', re: /listed no (included )?models?|no included model/i },
    { kind: 'cli-missing', re: /not installed|not found|exited with code 127|ENOENT|could not be found|was not found|no such file or directory/i },
    // IDX-1745: whole phrases the CLIs print, never a bare "sign in" or "unauthorized" in any sentence. "Unauthorized" counts only as an HTTP
    // status line ("401 Unauthorized", "HTTP 401", "API Error: 401"). The screen then asks the account's real status before it says signed out.
    { kind: 'not-signed-in', re: /not signed in|not logged in|please run \/login|login expired|log ?in expired|session expired, please|please (sign|log) ?in|(sign|log) ?in to continue|log in first|login required|authentication required|\b401\s+unauthori[sz]ed|unauthori[sz]ed\s*\(?(HTTP\s*)?401\)?|HTTP\/[\d.]+\s+401\b|API Error:?\s*401\b|status(?: code)?:?\s*401\b/i },
    { kind: 'trust', re: /trust (the|this) (folder|workspace)|workspace trust|trust was (refused|declined)|declined to trust|not trusted/i },
    // IDX-1706: the agent could not reach its server (a TLS or socket error). An old version can fail like this on a network a newer one handles.
    { kind: 'network', re: /EPROTO|TLS handshake|\bSSL\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network (is )?unreachable|certificate/i },
    { kind: 'resume-failed', re: /exited with code 126|permission denied|EACCES|EBADF|EPIPE|spawn\b.*(failed|error)|could not resume|resume failed|no conversation found|already in use|host (restarted|was restarted)|ECONNRESET/i },
    { kind: 'exited', re: /exited with|exit code|terminated|crashed|killed by signal/i },
  ] as readonly { kind: StartFailureKind; re: RegExp }[],
  kinds: {
    'other-sign-in': { title: SIGN_IN_SWITCH.title, reason: SIGN_IN_SWITCH.reason, fix: 'continue-sign-in', fixLabel: SIGN_IN_SWITCH.button, fixHint: SIGN_IN_SWITCH.hint },
    'no-copy': { title: 'This chat could not get its own copy', reason: 'New chats in this project work in their own copy, so they never change the project folder. The copy could not be made, so nothing has started.', fix: 'project-folder', fixLabel: 'Start in the project folder instead', fixHint: 'Only this chat works in the project folder. Other chats keep their own copies.' },
    'hung': { title: 'The agent did not answer', reason: 'It started but never said anything, so IDX stopped it.', fix: 'none', fixLabel: '', fixHint: '' },
    'garbage': { title: 'The agent printed something unreadable', reason: 'It started but did not speak the way IDX expects.', fix: 'none', fixLabel: '', fixHint: '' },
    'silent-exit': { title: 'The agent closed without answering', reason: 'It started and closed again without saying anything.', fix: 'none', fixLabel: '', fixHint: '' },
    'no-model': { title: 'No model to start on', reason: `This account lists no model that is included in your plan, and ${PRODUCT_NAME} never starts a billed model on its own.`, fix: 'model', fixLabel: 'Pick a model', fixHint: 'Pick one below, then it starts again.' },
    'cli-missing': { title: 'The agent is not installed', reason: `${PRODUCT_NAME} could not find the command on this Mac.`, fix: 'install', fixLabel: 'Install or set the path', fixHint: 'Install it, or point the app at where it lives.' },
    'not-signed-in': { title: 'Not signed in', reason: `The agent is installed but has no login yet. ${PRODUCT_NAME} never signs in for you.`, fix: 'sign-in', fixLabel: 'How to sign in', fixHint: 'Sign in once in a terminal, then try again.' },
    'trust': { title: 'The folder was not trusted', reason: `The agent asks to trust a folder the first time. ${PRODUCT_NAME} never answers that for you, so it stopped when you did not.`, fix: 'trust', fixLabel: 'About the trust question', fixHint: 'Start again and choose yes in the terminal when it asks.' },
    'resume-failed': { title: 'Could not pick this chat up again', reason: `The agent process could not be reopened, often after ${PRODUCT_NAME} restarted. Your earlier work is still in the agent.`, fix: 'start-over', fixLabel: 'Start the agent over', fixHint: 'Same chat, new agent process.' },
    'network': { title: "Couldn't connect", reason: "{cli} couldn't connect. Check your network, or update {cli}.", fix: 'update', fixLabel: 'Update {cli}', fixHint: 'A newer version is available. Your chats and settings are kept.' },
    'exited': { title: 'The agent stopped right away', reason: 'It started and then closed before you could use it.', fix: 'none', fixLabel: '', fixHint: '' },
    'ended': { title: 'This terminal ended', reason: 'Nothing runs behind it any more, so what you type reaches nothing.', fix: 'none', fixLabel: '', fixHint: '' },
    'unknown': { title: 'Could not start', reason: 'Something went wrong while starting. The details below say what the agent reported.', fix: 'none', fixLabel: '', fixHint: '' },
  } as Readonly<Record<StartFailureKind, { title: string; reason: string; fix: StartFailureFix; fixLabel: string; fixHint: string }>>,
  /** A terminal that ends this soon after it was opened never started: with a non-zero code inside `earlyExitMs`, or any code inside `instantExitMs`. */
  earlyExitMs: 10_000,
  instantExitMs: 3_000,
  /**
   * IDX-551: detection on a chat start (ACP and SDK streams). No protocol output at all within `noOutputMs` of the start = a hung CLI
   * (the process is stopped). Lines that are not protocol frames are kept (`junkLines`, each cut to `lineChars`) and shown as the cause.
   * `IDX_START_NO_OUTPUT_MS` overrides the wait (tests and live checks).
   * IDX-713: `reuseWindowMs` = how long after a failed start inside chat creation the first send reuses that failure instead of starting the CLI again.
   */
  detect: { noOutputMs: 15_000, reuseWindowMs: 10_000, envNoOutputMs: 'IDX_START_NO_OUTPUT_MS', junkLines: 6, lineChars: 160, sampleChars: 120 },
  /** How much of the terminal's last output goes into the failure's Details. */
  tailLines: 6,
  /** The exits, always in this order; an exit that does not apply is left out, never reordered. */
  exits: ['retry', 'fix', 'switch', 'cli', 'back', 'copy'] as readonly ('retry' | 'fix' | 'switch' | 'cli' | 'back' | 'copy')[],
  copy: {
    retry: 'Retry',
    restart: 'Restart',
    /** ticket 1862: the host's words for a write to a terminal it does not have. The `ended` kind is set by the view from the NotFound code, never read out of text. */
    terminalEnded: 'This terminal ended.',
    retrying: 'Trying again…',
    switchToChat: 'Switch to Chat',
    switchToTerminal: 'Switch to Terminal',
    chooseCli: 'Choose another agent',
    chooseCliHint: 'Starts a new chat; this one stays in the sidebar.',
    back: 'Back',
    updateAgent: (cli: string): string => `Update ${cli}`,
    updating: 'Updating…',
    updateDone: (cli: string): string => `${cli} is updated. Try again.`,
    updateFailed: (why: string): string => `Couldn't update: ${why}`,
    /** IDX-1745: a start that said "not signed in" is checked against the account's own status first (the same rule as the chat stop card). */
    signIn: {
      checkingTitle: 'Checking the sign-in',
      checking: (account: string): string => `Checking whether ${account} is still signed in…`,
      stillSignedInTitle: 'Said it was not signed in',
      stillSignedIn: (account: string): string => `The agent said it was not signed in, but ${account} is signed in. Retry should work.`,
      couldNotCheckTitle: 'Sign-in could not be checked',
      couldNotCheck: (account: string): string => `The agent said it is not signed in, and ${account} could not be checked just now. Retry, or check it in Accounts.`,
      thisAccount: 'This account',
    },
    copyDetails: 'Copy details',
    copied: 'Details',
    keys: 'Enter tries again. Esc goes back.',
    installCopy: 'Copy install command',
    setPath: 'Set path in Settings',
    openAccounts: 'Open Accounts',
    signInGeneric: 'Open the agent once in a terminal and sign in there.',
    removeChat: 'Remove this chat',
    sidebarState: 'Did not start',
    details: 'Details',
    /** One calm line on the fresh draft New chat makes after a failed start. */
    newChatNote: (failed: string, used: string): string => `${failed} did not start last time, so this chat uses ${used}. Pick another agent from the agent chip any time.`,
    newChatNoteDefault: (failed: string, used: string): string => `${failed} did not start last time, so this chat uses ${used}, the default.`,
  },
} as const;

/**
 * FS-12: why a chat's own copy (a git worktree) could not be made, in plain words. The git error itself is only matched here,
 * never shown raw; anything unrecognised gets the generic line. First match wins.
 */
export const COPY_FAILURE = {
  reasons: [
    { re: /no space left|ENOSPC|disk (is )?full/i, why: 'the disk is full' },
    { re: /index\.lock|\.lock['"]?: File exists|another git process/i, why: 'git is busy in this project (a lock file is in the way)' },
    { re: /file name too long|ENAMETOOLONG|path too long/i, why: 'a path in the project is too long' },
    { re: /already exists/i, why: 'a folder or branch with the same name is already there' },
    { re: /permission denied|EACCES|EPERM|read-only file system/i, why: 'the app may not write to that folder' },
    { re: /not a git repository|bad revision|unknown revision|invalid reference/i, why: 'git could not read this project' },
  ] as readonly { re: RegExp; why: string }[],
  unknown: 'git refused to make it',
  /** The first line of the failure, which `classifyStartFailure` reads as `no-copy`. */
  message: (why: string): string => `This chat's own copy of the project could not be made: ${why}.`,
  /** ticket 1933: the line in the chat when its removed copy was made again. */
  restoredNote: 'This chat\'s own copy of the project had been removed. It is back from its branch; installed packages may need installing again.',
  /** The line in the chat once the person chose the project folder for it. */
  inFolderNote: 'This chat works in the project folder, not in its own copy.',
} as const;

/** The plain sentence for a copy that could not be made (`err` is what git or the file system said). */
export function copyFailureMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const hit = COPY_FAILURE.reasons.find((r) => r.re.test(raw));
  return COPY_FAILURE.message(hit ? hit.why : COPY_FAILURE.unknown);
}

/** Which kind of failure a message is. */
export function classifyStartFailure(message: string): StartFailureKind {
  for (const p of START_FAILURE.patterns) if (p.re.test(message)) return p.kind;
  return 'unknown';
}

/** What a start found, before it becomes words. */
export interface StartProblem {
  /** `Grok`, `Claude`, ... */
  cli: string;
  kind: 'hung' | 'garbage' | 'silent-exit';
  /** The wait that ran out (hung). */
  seconds?: number | undefined;
  /** Lines the CLI printed that are not protocol frames, oldest first, plus its stderr lines. */
  lines?: readonly string[] | undefined;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * IDX-551: the plain sentence for a failed start, then the CLI's last lines (what "Details" and Copy details show).
 * The first line is the reason; `classifyStartFailure` recognises it again on the renderer side.
 */
export function describeStartProblem(p: StartProblem): string {
  const lines = (p.lines ?? []).map((l) => clip(redactCliOutput(l.trim()), START_FAILURE.detect.lineChars)).filter((l) => l !== '').slice(-START_FAILURE.detect.junkLines);
  const sample = lines[0] ? clip(lines[0], START_FAILURE.detect.sampleChars) : '';
  const first = p.kind === 'hung' ? `${p.cli} did not answer within ${p.seconds ?? 0} seconds, so IDX stopped it.`
    : p.kind === 'garbage' ? `${p.cli} printed something IDX could not read${sample ? `: "${sample}"` : '.'}`
      : `${p.cli} closed right away without printing anything.`;
  return lines.length > 0 ? `${first}\nLast lines from ${p.cli}:\n${lines.map((l) => `  ${l}`).join('\n')}` : first;
}

/** IDX-551: the no-output wait, with the env override (a positive number of ms) for tests and live checks. */
export function startNoOutputMs(env: Readonly<Record<string, string | undefined>>): number {
  const n = Number(env[START_FAILURE.detect.envNoOutputMs]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : START_FAILURE.detect.noOutputMs;
}

/**
 * IDX-551: what a failed start of a CLI that never spoke the protocol was. Null when it did speak (frames seen) or when it left only
 * stderr (the drivers' own wording for that already shows it). The CLI's stderr lines follow what it printed to stdout.
 */
export function diagnoseStart(i: { cli: string; frames: number; junk: readonly string[]; stderr: string; timedOut: boolean; exited: boolean; noOutputMs: number }): string | null {
  if (i.frames > 0) return null;
  const err = i.stderr.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  const lines = [...i.junk, ...err];
  if (i.junk.length > 0) return describeStartProblem({ cli: i.cli, kind: 'garbage', lines });
  if (i.timedOut) return describeStartProblem({ cli: i.cli, kind: 'hung', seconds: Math.max(1, Math.round(i.noOutputMs / 1000)), lines });
  if (i.exited && err.length === 0) return describeStartProblem({ cli: i.cli, kind: 'silent-exit' });
  return null;
}
