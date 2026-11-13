/**
 * ticket 1176 (SB4, SB5), ticket 1164 (K2): the sidebar's two columns, the kit `Row`'s own grid. Nav rows sit in the nav block's 8 px padding.
 * The scroll list is padded 16 px (ticket 1192), so a selected chat's fill starts and ends on that inset. Content starts 8 px inside the fill
 * (icon centre one 16 px slot further in). A chat nested under a project moves one `tree-indent` (24 px) inside the fill; the fill itself does not move.
 * Trailing meta (ages, counts) ends 8 px inside the row, the same on every row; hover actions overlay it and never reserve room.
 */
export const ROW_PAD = 'pl-2';
export const ROW_PAD_NESTED = 'pl-[calc(var(--spacing-tree-indent)+--spacing(2))]';
/** The one icon column: a 16 px icon or a 12 px status mark, centred in 16 px (the kit Row's leading slot). */
export const ICON_SLOT = 'flex size-icon shrink-0 items-center justify-center';
/** The trailing meta column of a row (age, count). Fixed right padding, so every age ends on one edge. */
export const TRAIL = 'flex h-control-sm shrink-0 items-center justify-end gap-1.5 pt-0.5 pr-2 text-xs text-sidebar-subtle-foreground tabular-nums';
/** Rows that have no icon of their own (View all, New chat in …, See more) start their text where a labelled row's label starts. */
export const LABEL_PAD = 'pl-[calc(--spacing(2)+var(--spacing-icon)+--spacing(2))]';
export const LABEL_PAD_NESTED = 'pl-[calc(var(--spacing-tree-indent)+--spacing(2)+var(--spacing-icon)+--spacing(2))]';
/** A section header row (Fold button): chevron in the icon column, label in the label column. */
export const SECTION_HEAD = 'h-control-sm min-h-0 gap-2 overflow-hidden pl-2 text-sidebar-muted-foreground hover:text-sidebar-foreground';
/** ticket 1164 (K2), ticket 1192: nest the control's content. The button already has `px-2`; this replaces its inline start so the selected fill stays on the list inset. */
export const ROW_NESTED = '[&_button]:ps-[calc(var(--spacing-tree-indent)+--spacing(2))] [&_a]:ps-[calc(var(--spacing-tree-indent)+--spacing(2))]';
/** The same indent for content that is not the row control (smart tags under the row). */
export const ROW_NESTED_PAD = 'ps-(--spacing-tree-indent)';
