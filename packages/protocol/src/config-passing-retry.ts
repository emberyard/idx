/*
 * IDX-1899: the waits and words for carrying on after a passing error (the rules are in passing-retry.ts). A leaf file: imports nothing.
 */
/** The agent's own process ended. Only a turn that was running is carried on. */
export const AGENT_EXIT = /(process exited|stopped) unexpectedly|\b(acp|agent) exited \(/i;

export const PASSING_RETRY = {
  /** ticket 1915: where the waits under way are kept, so a restart does not forget a promised carry-on. */
  ledgerKey: 'passingRetry.waits',
  /**
   * The waits before each carry-on. Their count is the most there are per message the person sent. ticket 1906: they reach past an hour, so an outage at night does
   * not leave a chat standing until morning (14 days of the owner's records: 111 of 122 standing hours began with an error).
   */
  delaysMs: [30_000, 120_000, 600_000, 1_800_000, 3_600_000],
  copy: {
    waiting: (left: string): string => `Carrying on by itself in ${left}`,
    cancel: 'Cancel',
    cancelFailed: 'Could not cancel',
    carried: 'Carried on by itself after a passing error.',
    failed: 'Could not carry on by itself after a passing error. Nothing was sent.',
    setting: 'Carry on after a passing error',
    help: 'When the service is busy or the network drops, the chat carries on by itself: after 30 seconds, then after longer waits, for up to about two hours. This uses some of your plan.',
  },
} as const;
