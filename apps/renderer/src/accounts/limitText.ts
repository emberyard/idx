import { ACCOUNTS, LIMIT_SENTENCE, detectLimitMessage, openCodeFailureOf } from '#config';

/**
 * A failure text that is really "the plan limit was reached".
 * ticket 364: Claude's own wording only ("You've hit your limit", "5-hour limit reached", "Claude usage limit reached", "out of extra
 * usage"). A bare "rate limit" (an HTTP 429, a tool's output, code that mentions one) is NOT a plan limit.
 * Its own file (no store, no React) so the sidebar's pure dot mapping can ask the same question.
 */
export const isLimitText = (text: string | null | undefined): boolean =>
  // ticket 1906: an OpenCode provider with no balance is not a plan limit (it has no reset); its own card says what to do.
  // A refusal is one short sentence; a long text that mentions a limit is prose (see `LIMIT_SENTENCE`).
  !!text && openCodeFailureOf(text) === null && text.trim().length <= LIMIT_SENTENCE.maxChars && (ACCOUNTS.usage.limitText.test(text) || detectLimitMessage(text, Date.now()) !== null);

/** ticket 1328: the reset time a limit sentence names ("resets 3:30pm"), when it names one that is still ahead. */
export const limitTextReset = (text: string | null | undefined, now = Date.now()): number | undefined =>
  (text ? detectLimitMessage(text, now)?.resetsAt : undefined);
