/**
 * ticket 1176 (SB4, SB5): the sidebar's two columns. Every row, header and nav item starts its content 4 px inside the list's own 8 px padding,
 * puts its icon or status mark in one 24 px slot (centre at x 24) and its label 8 px after the slot (x 44). A chat nested under a project moves
 * one `tree-indent` (24 px) right (label at x 68). Trailing meta (ages, counts) ends 8 px inside the row, the same on every row; hover actions
 * overlay it and never reserve room.
 */
export const ROW_PAD = 'pl-1';
export const ROW_PAD_NESTED = 'pl-[calc(var(--spacing-tree-indent)+--spacing(1))]';
/** The one icon column: a 16 px icon or a 12 px status mark, centred in 24 px. */
export const ICON_SLOT = 'flex size-6 shrink-0 items-center justify-center';
/** The trailing meta column of a row (age, count). Fixed right padding, so every age ends on one edge. */
export const TRAIL = 'flex h-control-sm shrink-0 items-center justify-end gap-1.5 pt-0.5 pr-2 text-xs text-sidebar-subtle-foreground tabular-nums';
/** Rows that have no icon of their own (View all, New chat in …, See more) start their text where a labelled row's label starts. */
export const LABEL_PAD = 'pl-[calc(--spacing(1)+--spacing(6)+--spacing(2))]';
export const LABEL_PAD_NESTED = 'pl-[calc(var(--spacing-tree-indent)+--spacing(1)+--spacing(6)+--spacing(2))]';
/** A section header row (Fold button): chevron in the icon column, label in the label column. */
export const SECTION_HEAD = 'h-control-sm min-h-0 gap-2 overflow-hidden pl-1 text-sidebar-muted-foreground hover:text-sidebar-foreground [&>[data-fold-chevron]]:mx-1';
