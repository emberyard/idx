/**
 * Words and limits for asking about a change, and for an agent driving the project's browser.
 * Kept out of the shared config file so other work can land beside it.
 */
export const PANES_ASK = {
  label: 'Ask the agent',
  /** The control's accessible name, and the first line of the note placed in the message box. */
  about: 'Ask the agent about this change',
  file: (path: string): string => `Ask the agent about this change\n\n${path}`,
  hunk: (path: string, index: number, total: number, header: string): string =>
    `Ask the agent about this change\n\n${path}\nChange ${index} of ${total}${header ? `\n${header}` : ''}`,
} as const;

export const PANES_DRIVE = {
  tool: 'idx_browser',
  title: 'Drive the browser',
  help: "Open a page in this project's browser, go back or forward, reload, read the visible text, click an element, or type into a field. The page loads in the background and never comes forward by itself. Click and type need a CSS selector.",
  waitMs: 8_000,
  pollMs: 50,
  /** ticket 1962: how long a page is given to load before the call goes on. Well under `waitMs`, which the host is timing. */
  settleMs: 5_000,
  /** ticket 1962: after this long nothing is clicked or typed any more, so an action never happens after the agent was told it failed. */
  actByMs: 7_000,
  /** Isolated world for the read, click and type scripts. Not the page's own JavaScript, and not the annotate world. */
  worldId: 917,
  urlMax: 2_000,
  selectorMax: 300,
  textMax: 4_000,
  titleMax: 300,
  idMax: 64,
  tabMax: 128,
  errorMax: 400,
  ops: ['open', 'back', 'forward', 'reload', 'read', 'click', 'type'] as const,
  copy: {
    offline: 'The browser is not open in the app.',
    noProject: 'Say which project, or call this from a chat in a project.',
    needUrl: 'An address is needed to open a page.',
    needSelector: 'A CSS selector is needed to click or type.',
    needText: 'Text is needed to type into the field.',
    noTab: 'That tab is not open. Open the page again.',
    noPage: 'No page is open in that tab.',
    blocked: 'That address is blocked.',
    unsupported: 'That address cannot be opened here.',
    noMatch: 'No element matches that selector.',
    notField: 'That element is not a text field.',
    noAnswer: 'The page did not answer.',
    timedOut: 'The browser did not answer in time.',
    stillLoading: 'The page is still loading.',
    tooSlow: 'The page is still loading. Nothing was clicked or typed.',
    unsure: 'The page did not answer in time. It may have acted. Read the page before trying again.',
  },
} as const;

export type BrowserDriveOp = (typeof PANES_DRIVE.ops)[number];
