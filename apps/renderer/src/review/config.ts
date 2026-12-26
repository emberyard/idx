/**
 * ticket 1166 lane D: the Changes view's sizes and storage keys. A file named `config.ts` is where the constants lint (ticket 35) allows numbers; the words
 * are `REVIEW.copy` and the limits `REVIEW` in `@idx/protocol/config-review`, never repeated here.
 */
export const VIEW = {
  /** Fixed row heights (px). A virtual list needs them known; nothing is measured per line (spec section 3 "Performance"). */
  rowPx: { file: 36, /** The space between two files. */ gap: 8, hunk: 28, line: 20, fold: 24, note: 28, thread: 28 },
  /** The comment box: chrome around the textarea, one textarea line, and how many lines it shows (3, grows to 10). */
  draft: { chromePx: 72, linePx: 20, minLines: 3, maxLines: 10 },
  /** File list rows (px) and the share of the height the stacked list may take (percent). */
  listRow: 28,
  listMaxPercent: 40,
  /** The left file column when the panel is wide (px). */
  column: 280,
  /** One monospace character at the code size (px): used once per view to size horizontal scroll and to estimate wrapped lines. */
  charPx: 7.8,
  /** ticket 1274 (real-app sweep D41): the code font is measured on this many characters (the Display size changes it), so a wrapped line's height is right and its text never runs past the pane edge. */
  probeChars: 64,
  /** Line-number gutters (characters, minimum) and the pin slot (px). */
  numberCh: 4,
  /** ticket 2034: the unified view's one line-number column (px). With the sign slot the text starts 64 px in. */
  numberPx: 40,
  /** ticket 1247: columns kept spare when estimating how many rows a wrapped line takes. */
  wrapSpareCh: 3,
  pinSlot: 24,
  /** Below this panel width the per-piece buttons show their icon only (the name stays whole). */
  compactBelow: 520,
  /** ticket 2018: below this width a file header's buttons are icons, so the file name keeps the room. */
  fileLabelsFrom: 760,
  /** The body width assumed before the first measurement (the docked panel). */
  assumedWidth: 760,
  /** Rows drawn above and below the viewport (px). */
  overscanPx: 480,
  /** Lines parsed per idle slice (spec: 2,000). */
  parseChunkLines: 2000,
  /** Keep the diff from jumping: how close to the top a row counts as "at the top" (px). */
  topSlackPx: 1,
  /** First lines of a very long drag-picked comment range are quoted; the range itself is capped by `REVIEW.comments.maxRangeLines`. */
  dimmedOpacity: 0.64,
} as const;

/** The cheap string hash used for a hunk when the host sent no `hunkHashes` (an older host): djb2. */
export const HASH = { seed: 5381, mul: 33, radix: 16 } as const;

export const STORAGE = {
  wrap: (projectId: string): string => `idx:changes:wrap:${projectId}`,
  scope: (sessionId: string): string => `idx:changes:scope:${sessionId}`,
};
