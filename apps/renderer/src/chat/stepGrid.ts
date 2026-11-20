/**
 * The work block's grid. The collapsed line is a chevron and one phrase ("Worked for 42s · 6 steps"). Its open list sits behind
 * a 1 px guide line under that chevron, 12 px in, with 4 px between rows. Each step is one line: icon, plain label, mono detail,
 * and its time at the right. What a step opens (its command and output, a diff) starts on the label column, under the label.
 *
 * Every class is written out in full. Tailwind finds classes by reading the source text,
 * so a class built from a template string is never generated (stepGrid.test.ts checks this).
 */
export const STEP_GRID = {
  chevron: 'size-icon',
  /** Header buttons put the chevron on the column edge (no extra left padding). */
  button: 'gap-1.5 pl-0 pr-1',
  /** The open step list: the guide line sits under the collapsed line's chevron; rows 4 px apart. */
  indent: 'ml-2 flex flex-col gap-1 border-l border-border pl-3',
  /** One step row: icon, label, detail, time. */
  row: 'gap-2 px-2',
  /** A step's icon column. */
  icon: 'size-icon shrink-0',
  /** What a step opens, and a picture it returned: on the label column (row inset 8 + icon 16 + gap 8). */
  body: 'ml-8',
} as const;
