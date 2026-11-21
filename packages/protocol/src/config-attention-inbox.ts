/**
 * The Needs you inbox: order, the extra rows (a long run, a limit, a worker), notification kinds,
 * quiet hours, and the menu-bar item. One file so parallel work does not collide. Browser-safe.
 */

export const ATTENTION_INBOX = {
  /** A finished reply at least this long is a long run in the inbox. It is not part of the needs-you count. */
  longRunMs: 10 * 60_000,
  /** The menu bar asks again for the working count. There is no event for a chat merely starting or stopping. */
  menuRefreshMs: 25_000,
  /** How many queued or waiting workers the inbox asks for. */
  waitingCap: 200,
  /** Snooze from the inbox uses the one-hour preset. A chat that needs you stays in the list. */
  snoozePreset: 'hour' as const,
  copy: {
    allClear: 'All clear',
    allClearMeaning: 'Nothing needs you.',
    allow: 'Allow',
    deny: 'Deny',
    open: 'Open',
    reply: 'Reply',
    replyPlaceholder: 'Reply…',
    send: 'Send',
    snooze: 'Snooze for an hour',
    projectFallback: 'Project',
    longRun: 'Finished a long run',
    limit: 'Usage limit',
    workerQueued: 'Waiting to start',
    workerNeeds: 'Worker needs you',
    openInbox: 'Open inbox',
    quietOff: 'Off',
    quietStart: 'Quiet hours start',
    quietEnd: 'Quiet hours end',
    /** A clock hour, 0–23, as the quiet-hours menu says it. */
    hourLabel: (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`,
    kindApproval: 'Approvals',
    kindQuestion: 'Questions',
    kindFailure: 'Failures',
    kindLimit: 'Limit hit',
    kindWorker: 'Workers waiting',
    menuWorking: (n: number) => (n === 1 ? '1 working' : `${n} working`),
    menuNeeds: (n: number) => (n === 1 ? '1 needs you' : `${n} need you`),
    keyAllow: 'Allow',
    keyDeny: 'Deny',
  },
} as const;

export type InboxNotifyKind = 'approval' | 'question' | 'failure' | 'longRun' | 'limit' | 'worker';
