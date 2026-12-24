/**
 * IDX-1888: Claude's `/goal`. Setting and clearing stay the CLI's own command; the app only says what the CLI recorded.
 *
 * Claude Code 2.1.357 sends no goal message to an ordinary SDK host (`active_goal` is only emitted in its cloud mode), and nothing at all
 * on stdout when a goal is met. What it does write, each time, is a `goal_status` attachment in the chat's transcript.
 */
export const GOAL = {
  attachment: 'goal_status',
  /** The transcript is written shortly after the turn's result: a second look. */
  settleMs: 1200,
  /** A stored condition or reason is clipped here (the CLI allows 4,000). */
  textChars: 4000,
  titleChars: 160,
  copy: {
    card: (condition: string): string => `Goal: ${condition}`,
    set: (condition: string): string => `Goal set: ${condition}`,
    progress: (condition: string): string => `Goal not met yet: ${condition}`,
    met: (condition: string): string => `Goal met: ${condition}`,
    /** Ended by a limit written in the condition ("or stop after 20 turns"). */
    stopped: (condition: string): string => `Goal stopped at its own limit: ${condition}`,
    failed: (condition: string): string => `Goal dropped, it cannot be met: ${condition}`,
    cleared: (condition: string): string => `Goal cleared: ${condition}`,
  },
} as const;

/** Rows about a goal that are not drawn: an active goal is shown in the chat's card, and `/goal clear` already answers in the chat. */
export const quietGoal = (p: { goal?: { state: string } | undefined }): boolean => p.goal !== undefined && p.goal.state !== 'met' && p.goal.state !== 'failed';
