/**
 * Parent and child rows share a grid. The parent chevron sits on the row edge.
 * The steps panel indents by one chevron plus the row gap, so every step chevron
 * is in one column, one level in. Output and the step label start one gap after that.
 */
const inset = 'calc(var(--idx-size-icon)+var(--idx-size-spacing)*1.5)';

export const STEP_GRID = {
  chevron: 'size-icon',
  /** Header buttons put the chevron on the column edge (no extra left padding). */
  button: 'gap-1.5 pl-0 pr-1',
  /** The steps panel, one level under the parent row. */
  indent: `pl-[${inset}]`,
  /** Output and a step's label column. */
  body: `ml-[${inset}]`,
  /** A nested chevron (Command) sits back on the step chevron column. */
  pull: `-ml-[${inset}]`,
} as const;
