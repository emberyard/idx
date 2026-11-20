/**
 * Parent and child rows share a grid. The parent chevron sits on the row edge.
 * The steps panel indents by one chevron plus the row gap, so every step chevron
 * is in one column, one level in. Output and the step label start one gap after that.
 *
 * Every class is written out in full. Tailwind finds classes by reading the source text,
 * so a class built from a template string is never generated (stepGrid.test.ts checks this).
 */
export const STEP_GRID = {
  chevron: 'size-icon',
  /** Header buttons put the chevron on the column edge (no extra left padding). */
  button: 'gap-1.5 pl-0 pr-1',
  /** The steps panel, one level under the parent row. */
  indent: 'pl-[calc(var(--idx-size-icon)+var(--idx-size-spacing)*1.5)]',
  /** Output and a step's label column. */
  body: 'ml-[calc(var(--idx-size-icon)+var(--idx-size-spacing)*1.5)]',
  /** A nested chevron (Command) sits back on the step chevron column. */
  pull: '-ml-[calc(var(--idx-size-icon)+var(--idx-size-spacing)*1.5)]',
} as const;
