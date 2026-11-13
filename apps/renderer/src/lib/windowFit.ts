/**
 * Window-size contract. Classes only: the minimum window is 720×480, a 2× page zoom
 * of that window is about 360 CSS px, and a filled 4K display at 2× is about 2560×1400 points.
 * Settings stays anchored to the left of the pane (`ml-12`, 3rem). Page columns centre.
 * jsdom cannot measure this. `WINDOW_FIT_LIVE_CHECKS` is the list for the display live suite.
 */

/** Left anchor is `ml-12` (3rem). The width is the rest of the pane, then capped by `LAYOUT.settingsColumnWidth`. */
export const SETTINGS_ANCHOR_CLASS = 'ml-12 mr-auto min-w-0 w-[calc(100%-3rem)]';

/** A page column: centred, never wider than the 960 px token, able to shrink inside a narrow pane. */
export const PAGE_COLUMN_CENTER_CLASS = 'mx-auto w-full min-w-0 max-w-chat-max';

/** The header slot the chat title draws into. It yields so the window controls stay inside the bar. */
export const TOPBAR_CHAT_SLOT_CLASS = 'flex min-w-0 flex-1 items-center overflow-hidden';

/**
 * Picture these in the display live suite (`scripts/live/shell-check.mjs`, `details-check.mjs`).
 * Do not assert computed layout in jsdom.
 */
export const WINDOW_FIT_LIVE_CHECKS = [
  '720×480 with the icon rail: the settings column does not scroll sideways, and the inbox, activity, and projects columns stay inside the pane',
  'Sidebar collapsed at 1100 and above: a long chat title truncates and the panel button stays in the window',
  'Right panel replaces the page under 1200, and docks beside it at 1200, 1440, and 2560',
  'Filled window about 2560×1400 points, and 3840×2160 at device scale 2: inbox, activity, and projects columns are centred; settings stays left-anchored at 720',
  'A very long chat title, project path, model name, and project name ellipsizes',
  '200% text zoom: control text is not clipped, and the settings left offset still matches the column',
] as const;
