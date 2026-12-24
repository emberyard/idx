/*
 * IDX-1899: the waits and words for carrying on after a passing error (the rules are in passing-retry.ts). A leaf file: imports nothing.
 */
export const PASSING_RETRY = {
  /** The waits before each carry-on. Their count is the most there are per message the person sent. */
  delaysMs: [30_000, 120_000],
  copy: {
    waiting: (left: string): string => `Carrying on by itself in ${left}`,
    cancel: 'Cancel',
    cancelFailed: 'Could not cancel',
    carried: 'Carried on by itself after a passing error.',
    setting: 'Carry on after a passing error',
    help: 'When the service is busy or the network drops, the chat carries on by itself after 30 seconds, then 2 minutes. This uses your plan’s quota.',
  },
} as const;
