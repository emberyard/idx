/**
 * IDX-1899: the one viewer for a file an agent made (Opened, and the Files tab's preview): sizes, waits and every word on it.
 */
export const VIEWER = {
  /** ticket 1962: how long a popped-out window waits for the window that holds the chat to take an ask. */
  askWaitMs: 1_000,
  /** The file on disk is looked at this often while it is on screen; a change is drawn once it held still for one look, or after `settleMaxMs`. */
  lookMs: 700,
  settleMaxMs: 3_000,
  /** The panel's share of the room beside the sidebar while a file is on screen, and the chat text it still leaves (px). A dragged width always wins. */
  areaShare: 0.55,
  chatText: 380,
  /** Text files outside every project folder the viewer may read (the owner opened them); anything else outside opens in the Browser or an editor. */
  readsOutside: ['.md', '.markdown', '.mdx', '.html', '.htm', '.csv', '.tsv', '.json', '.jsonl', '.geojson', '.txt', '.log', '.ipynb'] as readonly string[],
  /** How Chromium's PDF viewer opens (its own address options). */
  pdfView: '#navpanes=0&view=FitH',
  /** Files remembered as opened in this run (each may be shown from outside a project folder). */
  grantsMax: 400,
  /** Most files `Next` steps through. */
  setMax: 60,
  /** Scroll and zoom remembered for this many files in this run. */
  placesMax: 60,
  /** Picture zoom: percent steps of the two buttons, and the limits of a pinch. */
  zoomSteps: [10, 25, 50, 75, 100, 150, 200, 300, 400, 800] as readonly number[],
  zoomMin: 5,
  zoomMax: 1600,
  /** A picture that would fill less than this share of the width when it fits whole is fitted to the width instead (a long page capture). */
  tallShare: 0.45,
  /** A press that moved less than this is a click, not a drag (px). */
  dragSlopPx: 4,
  /** The smallest marked area (picture px). */
  areaMinPx: 6,
  /** A quoted selection keeps this many characters. */
  quoteChars: 1_200,
  /** Shortest selected line looked up in the source to name its line number. */
  lineLookupMin: 4,
  copy: {
    label: (name: string): string => `File: ${name}`,
    toolbar: 'File',
    prev: 'Previous file', next: 'Next file',
    place: (i: number, n: number): string => `${i} of ${n}`,
    inAnswer: (i: number, n: number): string => `File ${i} of ${n} in this answer`,
    inChat: (i: number, n: number): string => `File ${i} of ${n} in this chat`,
    zoomIn: 'Zoom in', zoomOut: 'Zoom out',
    toFit: 'Fit the panel', toActual: 'Actual size (100%)',
    source: 'Show the source', preview: 'Show the page',
    versions: 'Versions', now: 'Now, as it is on disk',
    version: (n: number): string => `Version ${n}`,
    whatChanged: 'What changed',
    oldVersion: (n: number): string => `Version ${n}, from this chat. The file on disk is newer.`,
    backToNow: 'Show it now',
    ask: 'Ask',
    askHelp: 'Put this file in the message box and write what to change. Nothing is sent.',
    askSelection: 'Ask about this',
    askInTerminal: 'This chat is in the terminal. Switch to Chat to ask from here.',
    askInAntigravity: 'Antigravity runs in its own terminal. Type your note there.',
    askAdded: 'Added to the message box.',
    askNoChat: 'That chat is not open. Open it, then ask again.',
    point: 'Point at a part', pointHelp: 'Mark a part to ask about. Nothing is sent.',
    pointOff: 'Stop pointing',
    pointPicture: 'Drag over the part you mean. Esc stops.',
    more: 'More',
    openBrowser: 'Open in Browser tab',
    copyPicture: 'Copy picture',
    wrap: 'Wrap long lines',
    strip: 'Pictures and videos',
    updated: 'Updated',
    scriptsOff: 'This page uses scripts, and they are off in this view.',
    folder: 'This is a folder', showFolder: 'Show in Finder',
    backInPage: 'Back to the page before',
  },
  /** The reference put in the message box. `at` is `@path`. */
  text: {
    file: (at: string): string => `In ${at}:`,
    lines: (at: string, from: number, to: number): string => (from === to ? `In ${at}, line ${from}:` : `In ${at}, lines ${from} to ${to}:`),
    selection: (at: string): string => `In ${at}, this part:`,
    time: (at: string, clock: string): string => `In ${at}, at ${clock}:`,
    area: (at: string, a: { x: number; y: number; w: number; h: number }, of: { w: number; h: number }): string =>
      `In ${at}, the area at x ${a.x}, y ${a.y}, ${a.w} \u00d7 ${a.h} px (the picture is ${of.w} \u00d7 ${of.h}):`,
  },
} as const;

/** Browser pages the viewer keeps loaded while another file is in front (coming back is instant and keeps the scroll). */
export const VIEWER_PAGES_KEPT = 2;
