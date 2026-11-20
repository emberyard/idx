/**
 * IDX-1045 the command board, retired by IDX-1163: the Inbox (`config-home.ts`) replaced it and the Board row now opens the Inbox. Only the
 * two words the sidebar and the palette still read are kept until the navigation lane (IDX-1163 lane C) drops those two rows. Delete this file then.
 */
export const COCKPIT = {
  nav: 'Inbox',
  palette: 'Open the Inbox',
} as const;
