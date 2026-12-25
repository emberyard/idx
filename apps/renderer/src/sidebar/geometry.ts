/**
 * ticket 1176 (SB4, SB5), ticket 1164 (K2): the sidebar's two columns, the kit `Row`'s own grid. Nav and the scroll list
 * both pad 8 px, and every top-level row pads 8 px inside that, so menu labels and list labels start on one x.
 * A chat under a project indents its own control by `tree-indent` (24 px). The fill moves with that control, so the
 * tree guide stays in the gap and does not cross the pill. Hover actions sit beside the control and are not indented.
 * Trailing meta (ages, counts) ends 8 px inside the row, the same on every row; hover actions overlay it and never reserve room.
 */
export const ROW_PAD = 'pl-2';
export const ROW_PAD_NESTED = 'pl-[calc(var(--spacing-tree-indent)*2+--spacing(2))]';
/** The one icon column: a 16 px icon or a 12 px status mark, centred in 16 px (the kit Row's leading slot). */
export const ICON_SLOT = 'flex size-icon shrink-0 items-center justify-center';
/** The trailing meta column of a row (age, count). Fixed right padding, so every age ends on one edge. */
export const TRAIL = 'flex h-control-sm shrink-0 items-center justify-end gap-1.5 pt-0.5 pr-2 text-xs text-sidebar-subtle-foreground tabular-nums';
/** Rows that have no icon of their own (View all, New chat in …, See more) start their text where a labelled row's label starts. */
export const LABEL_PAD = 'pl-[calc(--spacing(2)+var(--spacing-icon)+--spacing(2))]';
export const LABEL_PAD_NESTED = 'pl-[calc(var(--spacing-tree-indent)*2+--spacing(2)+var(--spacing-icon)+--spacing(2))]';
/** A line with no lead of its own that sits under a shelf heading (level 1). */
export const LABEL_PAD_SHELF = 'pl-[calc(var(--spacing-tree-indent)+--spacing(2)+var(--spacing-icon)+--spacing(2))]';
/** A section header row (Fold button): chevron in the icon column, label in the label column. */
export const SECTION_HEAD = 'h-control-sm min-h-0 gap-2 overflow-hidden pl-2 text-sidebar-header-foreground hover:text-sidebar-foreground';
/**
 * ticket 1164 (K2), ticket 1192: indent the row's main control only (pass this as `controlProps.className`).
 * Margin, not padding: the selected fill starts after the tree guide. `max-w` keeps the margin inside the row.
 */
/** The "No chats yet. New chat" line under an empty project: a secondary line, quieter than a real chat row, brightening only on hover or keyboard focus. */
export const ROW_EMPTY = '[&_[data-row-title]]:text-sidebar-subtle-foreground hover:[&_[data-row-title]]:text-sidebar-foreground focus-visible:[&_[data-row-title]]:text-sidebar-foreground';
/**
 * ticket 1757: ONE left ladder, each level one tree-indent (24 px) in, a 16 px lead slot and an 8 px gap before the text (shelf heading: icon 20, label 44).
 * Level 1 = a row under a shelf heading (a project; a chat with no project); level 2 = a chat under a project. Both shelves hang their chats at the same step.
 */
export const ROW_SHELF = 'ms-(--spacing-tree-indent) max-w-[calc(100%-var(--spacing-tree-indent))]';
export const ROW_NESTED = 'ms-[calc(var(--spacing-tree-indent)*2)] max-w-[calc(100%-var(--spacing-tree-indent)*2)] pl-6';
/**
 * ticket 2030: the chat row. 24 px in from the row's edge, then a 12 px slot for the state mark, 8 px, then the title; 13/16 text with 5 px above
 * and below, so one line is 26 and each further line adds 16.
 */
export const CHAT_ROW = 'min-h-6.5 py-1.25 pl-6 [&_[data-row-title]]:sidebar-chat [&_[data-row-meta]]:h-4 [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-meta]]:-ml-2';
/** ticket 2030: a name is never cut: it takes a second line, and a third in a window narrower than this (CSS px). */
export const TITLE_WRAP_BELOW = 1200;
/**
 * ticket 1894: a row hung under a chat (its sub chats, the runs of a try): one 16 px step inside its list, so its mark stands under the parent's
 * title. Its own step, never `tree-indent`: the calmer screen sets that to 0 and the rows under a chat must still read as under it.
 */
export const ROW_UNDER = 'ms-4 max-w-[calc(100%-1rem)]';
/** The same indent for content that is not the row control (smart tags under the row). */
export const ROW_NESTED_PAD = 'ps-[calc(var(--spacing-tree-indent)*2)]';
/**
 * ticket 1757: the right grid. Two fixed columns from the right edge (the row's own 8 px padding inside the list's 8 px): R2 (16 px) is a quiet mark at rest and the second
 * action on hover; R1 (28 px) is a time, count or key at rest and the menu on hover; 4 px apart. Every row kind draws them through `RowEnd`, so every time, mark and
 * hover button lines up in two columns; hover actions sit over them and reserve nothing.
 */
export const R_COLUMNS = 'grid-cols-[var(--spacing-sidebar-r2)_var(--spacing-sidebar-r1)] gap-x-(--spacing-sidebar-r-gap)';

/** ticket 2030: a sidebar row's menu opens from its button's left edge, this far under it (px). */
export const ROW_MENU_GAP = 8;
