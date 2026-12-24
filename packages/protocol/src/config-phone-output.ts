/**
 * IDX-1899 (change 16): a phone gets the END of a tool's output, not all of it, and asks the Mac for the rest when the person taps.
 * One new file so parallel phone work does not collide. Browser-safe: no node built-ins.
 */
export const PHONE_OUTPUT = {
  /** Feature id: a phone that lists it in `host.hello` can show a shortened output. Any other phone still gets whole outputs. */
  feature: 'output.tail',
  /** The Mac sends this many last lines, and never more characters than `maxChars`. */
  maxLines: 12,
  maxChars: 2048,
  /** "Show all" returns at most the last this many characters (a log of many megabytes stays on the Mac). */
  fullMaxChars: 100_000,
  /** The iPhone draws at most this many lines after "Show all"; Copy still takes everything that arrived. */
  fullMaxLines: 400,
  /** A turn's changes on a phone: one line is cut to this many characters, and past `diffMaxBytes` in all a file is "too large". */
  diffLineMaxChars: 2000,
  diffMaxBytes: 600_000,
  copy: {
    /** The answer is larger than the sealed connection can carry. */
    tooBig: 'Too big to show here. Open it on your Mac.',
    showAll: (lines: number): string => (lines > 1 ? `Show all ${lines} lines` : 'Show all'),
    loading: 'Loading…',
    failed: 'Could not load the rest. Try again.',
  },
} as const;
