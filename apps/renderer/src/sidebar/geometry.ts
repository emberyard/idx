/**
 * ticket 1176 (SB4, SB5), ticket 1164 (K2): the sidebar's two columns, the kit `Row`'s own grid. Nav and the scroll list
 * both pad 8 px, and every top-level row pads 8 px inside that, so menu labels and list labels start on one x.
 * A chat under a project indents its own control by `tree-indent` (24 px). The fill moves with that control, so the
 * tree guide stays in the gap and does not cross the pill. Hover actions sit beside the control and are not indented.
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
export const SECTION_HEAD = 'h-control-sm min-h-0 gap-2 overflow-hidden pl-2 text-sidebar-header-foreground hover:text-sidebar-foreground';
/**
 * ticket 1164 (K2), ticket 1192: indent the row's main control only (pass this as `controlProps.className`).
 * Margin, not padding: the selected fill starts after the tree guide. `max-w` keeps the margin inside the row.
 */
/** The "No chats yet. New chat" line under an empty project: a secondary line, quieter than a real chat row, brightening only on hover or keyboard focus. */
export const ROW_EMPTY = '[&_[data-row-title]]:text-sidebar-subtle-foreground hover:[&_[data-row-title]]:text-sidebar-foreground focus-visible:[&_[data-row-title]]:text-sidebar-foreground';
export const ROW_NESTED = 'ms-(--spacing-tree-indent) max-w-[calc(100%-var(--spacing-tree-indent))]';
/** The same indent for content that is not the row control (smart tags under the row). */
export const ROW_NESTED_PAD = 'ps-(--spacing-tree-indent)';
