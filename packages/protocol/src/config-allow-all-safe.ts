import { PHONE_V2 } from './config-phone-v2.js';

/**
 * IDX-1163 lane D: "Allow all safe". One click allows several waiting requests, so the rule for "safe" is narrow and written here once.
 * Safe = the host judge rated the request `safe` (Low risk) AND it is a plain tool approval (not a question, plan or form) AND it is not
 * held by Bypass AND no serious rule applies (hard reset, force push, delete, spend) AND its chat is running and not in a terminal.
 * A request with no rating is NOT safe. Its own file, so other work on config does not collide with it.
 */
export const ALLOW_ALL_SAFE = {
  /** How long Allow all safe waits before it sends, so Undo can still stop it. The phone's Undo length, so both feel the same. */
  undoMs: PHONE_V2.undoMs,
  /** How often the undo line refreshes its seconds, and how long a second is. */
  tickMs: 250,
  secondMs: 1000,
  copy: {
    /** The button: the words, then the count in a small tabular figure (no brackets). */
    buttonLabel: 'Allow all safe',
    button: (n: number): string => `Allow all safe ${n}`,
    buttonHint: 'Allow every waiting request the judge rated Low risk. You see the list first.',
    confirmTitle: (n: number): string => `Allow ${n} low-risk ${n === 1 ? 'request' : 'requests'}?`,
    confirmNote: 'Only requests rated Low risk are listed. Anything that arrives now is not included.',
    confirmCancel: 'Not now',
    confirmGo: (n: number): string => `Allow ${n}`,
    pick: (what: string): string => `Include ${what}`,
    allowing: (n: number, seconds: number): string => `Allowing ${n} in ${seconds} s`,
    undo: 'Undo',
    sendNow: PHONE_V2.copy.runNow,
    undone: 'Nothing was allowed.',
    allowed: (n: number): string => `Allowed ${n}.`,
    skipped: (n: number): string => `${n} no longer qualified and was left waiting.`,
    failed: (reason: string): string => `Could not allow: ${reason}`,
    failedSummary: (n: number): string => `${n} could not be allowed and stay in Needs you.`,
    dismiss: 'Close',
    /** How long "Nothing was allowed" stays before it leaves on its own. */
    resultMs: 4000,
    unknownReason: 'the host did not say why',
  },
} as const;
