/**
 * IDX-1223: the Worked chevron, each step chevron, and the output under a step share one column.
 * The chevron is the 16 px icon. The label and the output start one gap after it.
 */
export const STEP_GRID = {
  chevron: 'size-icon',
  /** Header buttons put the chevron on the column edge (no extra left padding). */
  button: 'gap-1.5 pl-0 pr-1',
  /** Output, pictures and thinking text start where the step label starts. */
  body: 'ml-[calc(var(--idx-size-icon)+var(--idx-size-spacing)*1.5)]',
} as const;
