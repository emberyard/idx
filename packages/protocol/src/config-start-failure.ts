import { PRODUCT_NAME } from './config.js';

/**
 * IDX-531: every start or resume failure screen reads its words from this one table. A new table in its own file
 * (not config.ts) so work on other CLIs' strings does not collide with it. Browser-safe: no node built-ins.
 */

/** What went wrong, in the few ways a start can fail. Everything unrecognised is `unknown`. */
export type StartFailureKind = 'no-model' | 'cli-missing' | 'not-signed-in' | 'trust' | 'resume-failed' | 'exited' | 'unknown';

/** What "Fix it here" does for a kind: `none` hides the button. */
export type StartFailureFix = 'model' | 'install' | 'sign-in' | 'trust' | 'start-over' | 'none';

export const START_FAILURE = {
  /** Message text -> kind, first match wins. The host's own words (a `conflict` message, a spawn error, the CLI's refusal). */
  patterns: [
    { kind: 'no-model', re: /listed no (included )?models?|no included model/i },
    { kind: 'cli-missing', re: /not installed|not found|exited with code 127|ENOENT|could not be found|was not found|no such file or directory/i },
    { kind: 'not-signed-in', re: /not signed in|not logged in|sign in|log in first|login required|unauthori[sz]ed|authentication required/i },
    { kind: 'trust', re: /trust (the|this) (folder|workspace)|workspace trust|trust was (refused|declined)|declined to trust|not trusted/i },
    { kind: 'resume-failed', re: /exited with code 126|permission denied|EACCES|EBADF|EPIPE|spawn\b.*(failed|error)|could not resume|resume failed|no conversation found|already in use|host (restarted|was restarted)|ECONNRESET/i },
    { kind: 'exited', re: /exited with|exit code|terminated|crashed|killed by signal/i },
  ] as readonly { kind: StartFailureKind; re: RegExp }[],
  kinds: {
    'no-model': { title: 'No model to start on', reason: `This account lists no model that is included in your plan, and ${PRODUCT_NAME} never starts a billed model on its own.`, fix: 'model', fixLabel: 'Pick a model', fixHint: 'Pick one below, then it starts again.' },
    'cli-missing': { title: 'The CLI is not installed', reason: `${PRODUCT_NAME} could not find the command on this Mac.`, fix: 'install', fixLabel: 'Install or set the path', fixHint: 'Install it, or point the app at where it lives.' },
    'not-signed-in': { title: 'Not signed in', reason: `The CLI is installed but has no login yet. ${PRODUCT_NAME} never signs in for you.`, fix: 'sign-in', fixLabel: 'How to sign in', fixHint: 'Sign in once in a terminal, then try again.' },
    'trust': { title: 'The folder was not trusted', reason: `The CLI asks to trust a folder the first time. ${PRODUCT_NAME} never answers that for you, so it stopped when you did not.`, fix: 'trust', fixLabel: 'About the trust question', fixHint: 'Start again and choose yes in the terminal when it asks.' },
    'resume-failed': { title: 'Could not pick this chat up again', reason: `The CLI process could not be reopened, often after ${PRODUCT_NAME} restarted. Your earlier work is still in the CLI.`, fix: 'start-over', fixLabel: 'Start the CLI over', fixHint: 'Same chat, new CLI process.' },
    'exited': { title: 'The CLI stopped right away', reason: 'It started and then closed before you could use it.', fix: 'none', fixLabel: '', fixHint: '' },
    'unknown': { title: 'Could not start', reason: 'Something went wrong while starting. The details below say what the CLI reported.', fix: 'none', fixLabel: '', fixHint: '' },
  } as Readonly<Record<StartFailureKind, { title: string; reason: string; fix: StartFailureFix; fixLabel: string; fixHint: string }>>,
  /** A terminal that ends this soon after it was opened never started: with a non-zero code inside `earlyExitMs`, or any code inside `instantExitMs`. */
  earlyExitMs: 10_000,
  instantExitMs: 3_000,
  /** How much of the terminal's last output goes into the failure's Details. */
  tailLines: 6,
  /** The exits, always in this order; an exit that does not apply is left out, never reordered. */
  exits: ['retry', 'fix', 'switch', 'cli', 'back', 'copy'] as readonly ('retry' | 'fix' | 'switch' | 'cli' | 'back' | 'copy')[],
  copy: {
    retry: 'Retry',
    retrying: 'Trying again…',
    switchToChat: 'Switch to Chat',
    switchToTerminal: 'Switch to Terminal',
    chooseCli: 'Choose another CLI',
    chooseCliHint: 'Starts a new chat; this one stays in the sidebar.',
    back: 'Back',
    copyDetails: 'Copy details',
    copied: 'Details',
    keys: 'Enter tries again. Esc goes back.',
    installCopy: 'Copy install command',
    setPath: 'Set path in Settings',
    openAccounts: 'Open Accounts',
    signInGeneric: 'Open the CLI once in a terminal and sign in there.',
    removeChat: 'Remove this chat',
    sidebarState: 'Did not start',
    details: 'Details',
    /** One calm line on the fresh draft New chat makes after a failed start. */
    newChatNote: (failed: string, used: string): string => `${failed} did not start last time, so this chat uses ${used}. Pick another CLI from the CLI chip any time.`,
    newChatNoteDefault: (failed: string, used: string): string => `${failed} did not start last time, so this chat uses ${used}, the default.`,
  },
} as const;

/** Which kind of failure a message is. */
export function classifyStartFailure(message: string): StartFailureKind {
  for (const p of START_FAILURE.patterns) if (p.re.test(message)) return p.kind;
  return 'unknown';
}
