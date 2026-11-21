/**
 * Design v5: a chat that waits on you stays in its own project list and wears the amber dot there; there is no separate Needs you group in the sidebar
 * (the bell in the footer lists them). `NO_IDS` is the empty set the list builders take where they once took the waiting chats.
 */
export const NO_IDS: ReadonlySet<string> = new Set<string>();

/** ticket 1264: a pinned chat is listed in the Pinned group, not in its project group (one row per chat). */
export const notPinned = (x: { pinned: boolean }): boolean => !x.pinned;
