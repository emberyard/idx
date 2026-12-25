/**
 * Desktop shell (apps/desktop) constants.
 * Lives in its own file while subsystem A owns config.ts; folded into config.ts at merge.
 * Browser-safe: no node built-ins.
 */

import { ABOUT, COMPOSER, LAYOUT, NEEDS_YOU, RENDERER_DEV_PORT } from './config.js';

// PRODUCT_NAME, APP_ID, DATA_DIR_NAME, ENV_DATA_DIR, HOST_BIND_ADDRESS, hostUrl() and the lockfile path
// (idxPathsFromRoot) live in config.ts; only desktop-specific values are here.

export const HOST_START_TIMEOUT_MS = 15_000;
/**
 * IDX-1890: a start on a loaded Mac can take far longer than one start timeout. A host that is still alive gets this many further waits
 * (2 minutes in all) before it is replaced: killing it only starts the same slow start again.
 */
export const HOST_START_EXTRA_WAITS = 7;
export const HOST_LOCK_POLL_MS = 100;
export const HOST_PING_INTERVAL_MS = 5_000;
export const HOST_PING_TIMEOUT_MS = 3_000;
export const HOST_PING_MAX_MISSES = 3;
/**
 * IDX-1861: a host whose own stall watch said lately that its event loop is blocked is busy, not dead: it is killed only after this long
 * without an answered ping. A host with no stall report is killed after `HOST_PING_MAX_MISSES`. Either way one last ping is tried first.
 */
export const HOST_STALLED_KILL_MS = 60_000;
export const HOST_RESTART_BASE_MS = 500;
export const HOST_RESTART_MAX_MS = 30_000;
export const HOST_STABLE_RESET_MS = 60_000;
export const HOST_STOP_GRACE_MS = 5_000;
export const HOST_RECONNECT_DELAY_MS = 1_000;
export const HOST_RPC_TIMEOUT_MS = 30_000;
/**
 * IDX-49: the Mac sleeping must never look like a hung host. While asleep the ping watchdog is paused; after wake it
 * waits this long (the host process, the network stack and the loopback socket all wake up too) before it pings again.
 */
export const HOST_RESUME_GRACE_MS = 30_000;
/**
 * IDX-49: a watchdog tick this much later than scheduled means the process was suspended (a sleep powerMonitor did not
 * report, e.g. a dark wake): treated as a wake, never as missed pings.
 */
export const HOST_CLOCK_JUMP_MS = 30_000;
/**
 * IDX-49: after 'suspend', on-time timer ticks for this long mean the Mac is awake and the 'resume' event was missed
 * (the system can also take a few seconds to actually sleep after 'suspend'): the watchdog resumes anyway.
 */
export const HOST_SUSPEND_MAX_AWAKE_MS = 120_000;
/** IDX-49: dev builds only — `1` exposes powerMonitor suspend/resume to the main-process inspector for a live check. */
export const ENV_TEST_POWER_HOOK = 'IDX_TEST_POWER_HOOK';
/**
 * IDX-7: dev builds only — `1` exposes the window list (kind, content bounds, views) and close/resize to the
 * main-process inspector, and `IDX_HIDE_WINDOWS=1` keeps every window off screen (scratch instances are driven and
 * captured over CDP only; a hidden window is never shown, even when IDX "focuses" it — that is logged instead).
 */
export const ENV_TEST_WINDOWS_HOOK = 'IDX_TEST_WINDOWS_HOOK';
export const ENV_HIDE_WINDOWS = 'IDX_HIDE_WINDOWS';
/** IDX-49: after wake main checks its own host socket with one ping this long; no answer = reconnect it (quietly). */
export const HOST_RESUME_SOCKET_CHECK_MS = 5_000;
export const TOP_BAR_HEIGHT_PX = 44;
/**
 * Ticket 1576: the native window buttons (red, yellow, green) in window points. They are drawn by macOS and never scale with the page's
 * Display size zoom, so everything about them is computed from here, by main (where they go) and by the page (what it leaves clear).
 * `x` is the left edge of the red button; `width` runs to the right edge of the green one; `height` is the button; `gapAfter` is the clear
 * space the first control keeps after the green button; `rowCssPx` is the header row every window kind draws them in (the `chat-header`
 * size token, a test ties the two); `rowTopCssPx` is the gap above it (the sheet gap, `--sheet-gap`: the work sheet floats that far below the
 * window top, so every row that holds the buttons starts there, the sidebar band and the full-window views included).
 */
export const TRAFFIC_LIGHTS = { x: 16, width: 54, height: 14, gapAfter: 12, rowCssPx: 46, rowTopCssPx: 8 } as const;

export interface TrafficGeometry {
  /** Width in CSS px the page leaves at the left of the row; 0 where there are no buttons (native full screen). */
  insetCss: number;
  /** Where main puts the buttons (window points, top-left of the group): the row's centre line minus half a button. */
  position: { x: number; y: number };
  /** The row's centre line in window points (top gap plus half the row, times the zoom). */
  centerPt: number;
}

/** The one geometry: for a page zoom (Display size) and whether the buttons are on screen. Pure. */
export function trafficGeometry(zoom: number, fullScreen = false): TrafficGeometry {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const centerPt = ((TRAFFIC_LIGHTS.rowTopCssPx + TRAFFIC_LIGHTS.rowCssPx / 2) * z);
  return {
    insetCss: fullScreen ? 0 : Math.ceil((TRAFFIC_LIGHTS.x + TRAFFIC_LIGHTS.width + TRAFFIC_LIGHTS.gapAfter) / z),
    position: { x: TRAFFIC_LIGHTS.x, y: Math.round(centerPt - TRAFFIC_LIGHTS.height / 2) },
    centerPt,
  };
}

/** Where a new window's buttons start (page zoom 1; main moves them as soon as the page reports its Display size). */
export const TRAFFIC_LIGHT_POSITION = trafficGeometry(1).position;
/** Work area assumed when no display is known; a new window is `LAYOUT.window.defaultFraction` of the real work area. */
export const WINDOW_DEFAULT_SIZE = { width: 1440, height: 900 } as const;
export const WINDOW_MIN_SIZE = { width: LAYOUT.window.minWidth, height: LAYOUT.window.minHeight } as const;
export const WINDOW_SAVE_DEBOUNCE_MS = 400;
/**
 * IDX-1710: a window whose page process died (killed by a stray `pkill`, crashed, out of memory) reloads itself, at most
 * `maxReloads` times in `windowMs`, so a page that keeps dying does not loop. Closing a window while its page is gone never
 * saves an empty tab strip: its projects come back at the next start (and with Reopen Closed Window now).
 */
export const WINDOW_PAGE_RECOVERY = { maxReloads: 3, windowMs: 60_000 } as const;
/** IDX-30: first window's id + bounds (in the data dir), so the next launch opens it before the host is up. */
export const WINDOW_HINT_FILE = 'window-hint.json';
/** Ticket 719: last bounds, display and role of every window, written as they change so a crash still restores them. */
export const WINDOW_ROSTER_FILE = 'window-roster.json';
export const DRAG_DROP_GRACE_MS = 150;
export const UPDATE_CHECK_DELAY_MS = 5_000;
export const UPDATE_PERIODIC_CHECK_MS = 4 * 60 * 60 * 1000;
export const UPDATE_INSTALL_DELAY_MS = 3_000;
/** IDX-1958: "When they finish" holds while a window is in front and the person typed or clicked in the last this many seconds. */
export const UPDATE_ARMED_QUIET_S = 60;
/** ticket 1926: the installer's own fetch and check of the update, while everything still runs. Generous: a failure here costs nothing. */
export const UPDATE_STAGE_TIMEOUT_MS = 10 * 60_000;
/** ticket 1926: the app is still here this long after asking to install, with its engine stopped: start it again. */
export const UPDATE_INSTALL_QUIT_TIMEOUT_MS = 60_000;
/** ticket 1926: reads of the saved windows at start; after they fail, another every `laterMs`. Nothing is saved until one succeeds. */
export const RESTORE_READ = { tries: 3, waitMs: 1_000, laterMs: 15_000 } as const;
/** IDX-56: the published blockmap of a just-downloaded update (seeds the differential cache, see updater/diff-cache.ts). */
export const UPDATE_BLOCKMAP_FETCH_TIMEOUT_MS = 60_000;
export const UPDATE_GITHUB_RELEASES_BASE = 'https://github.com';
export const UPDATE_RETRY_BACKOFF_MS = [2_000, 8_000, 20_000] as const;
/** IDX-395: after a check has failed (the quick retries above are used up), main tries again in the background after 5 min, then 15, then every 60 min, until one succeeds. */
export const UPDATE_CHECK_RETRY_MS = [5 * 60_000, 15 * 60_000, 60 * 60_000] as const;
/** Renderer Vite dev server. */
export const RENDERER_DEV_URL_DEFAULT = `http://localhost:${RENDERER_DEV_PORT}`;
/** Dev override for the renderer URL. */
export const ENV_RENDERER_URL = 'IDX_RENDERER_URL';
/** Dev/test override: run the host with this Node binary instead of Electron-as-Node. */
export const ENV_HOST_NODE = 'IDX_HOST_NODE';
/** startApp shows the "host failed to start" dialog after this long without a ready host. */
export const HOST_FIRST_READY_TIMEOUT_MS = 20_000;
/** IDX-550: dev builds only: a shorter first-ready wait for live checks of the silent-host screen. */
export const ENV_HOST_FIRST_READY_MS = 'IDX_HOST_FIRST_READY_MS';
/** Last host stderr/stdout lines kept for that dialog. */
export const HOST_OUTPUT_TAIL_LINES = 20;
/** Dock badge shows "99+" above this. */
export const DOCK_BADGE_MAX = 99;
/**
 * IDX-159: the Dock icon's right-click menu (Mac-app pattern: Safari/Slack/VS Code). Groups, separated: Waiting on
 * you (N), Pinned, Recent, then actions; macOS adds the open windows itself. Rows are capped and titles cut short;
 * the menu is rebuilt `debounceMs` after attention, project or Yantra state changes.
 */
export const DOCK_MENU = {
  waitingMax: 5,
  pinnedMax: 5,
  recentMax: 5,
  labelMax: 40,
  debounceMs: 250,
  copy: {
    waiting: (n: number) => `${NEEDS_YOU.label} (${n})`,
    allWaiting: NEEDS_YOU.dockAll,
    pinned: 'Pinned',
    recent: 'Recent',
    newChat: 'New Chat With No Project',
    newSandbox: 'New Scratch Folder',
    search: 'Search…',
    newWindow: 'New Window',
    yantra: 'Add Projects from Yantra…',
  },
  /** Renderer command for "Add Projects from Yantra…" (opens the IDX-114 picker). */
  yantraCommand: 'add-from-yantra',
} as const;
/** A window must keep at least this much (px) on screen to stay grabbable; smaller placements re-centre. */
export const WINDOW_MIN_GRAB_PX = { width: 100, height: 20 } as const;
/** A torn-off project window opens with the cursor this far (px) into its top bar. */
export const TEAR_OFF_GRAB_PX = { x: 120, y: 20 } as const;
/** New windows cascade by this many px from the previous one. */
export const WINDOW_CASCADE_PX = 32;
/**
 * IDX-7 view windows (one popped-out chat, terminal, diff or file): default size, opened beside the source window,
 * and their own smaller minimum (no sidebar or panel to fit). Slim chrome: the top bar is `TOP_BAR_HEIGHT_PX`.
 */
export const VIEW_WINDOW = {
  defaultSize: { width: 760, height: 860 },
  minSize: { width: 420, height: 320 },
  /** A popped-out window is one chat. New chat is handed to the project window; this one does not switch. */
  newChatStays: 'This window keeps the open chat. The new chat opens in the project window.',
} as const;
/** Child-process timeouts in main: `defaults read`, an editor CLI, Spotlight lookups. */
export const SHELL_TIMEOUT_MS = { defaultsRead: 2_000, openEditor: 10_000, mdfind: 3_000, sips: 15_000 } as const;
/** IDX-45: a re-encoded image still over COMPOSER.imageMaxBytes as PNG is written as JPEG at this quality (0–100). */
export const IMAGE_JPEG_QUALITY = 90;
/** IPC argument limits (renderer input is untrusted): URL and path length, id length, ids per window, drop index. */
export const IPC_LIMITS = { urlChars: 8_192, pathChars: 4_096, idChars: 256, projectsPerWindow: 500, dropIndexMax: 10_000, dialogTitleChars: 200, dialogButtonChars: 40 } as const;
/** IDX-314: a reminder ("notify me when my limit resets"): at most this many pending, no further out than this, text capped. */
export const REMINDERS = { maxPending: 20, maxAheadMs: 8 * 24 * 3_600_000, titleChars: 120, bodyChars: 240 } as const;
/** HTTP statuses the `idx-file://` protocol answers with. */
/** ticket 1247 r2: the first-page picture of a PDF on its no-preview card (Quick Look in the main process): which files, and how big (px). */
export const FILE_THUMBNAIL = { extensions: ['.pdf'] as readonly string[], sizePx: 640 } as const;
export const HTTP_STATUS = { ok: 200, partialContent: 206, temporaryRedirect: 307, forbidden: 403, notFound: 404, methodNotAllowed: 405, rangeNotSatisfiable: 416 } as const;
/** IDX-65: a new tab opens on the start page (no page loaded); this is only what a blocked or empty address loads. */
export const BROWSER_HOME_URL = 'about:blank';
/** Browser tabs, URLs, device mode and zoom per project, under the data dir (restored after relaunch). */
export const BROWSER_STATE_FILE = 'browser-state.json';
export const BROWSER_STATE_SAVE_DEBOUNCE_MS = 400;
/** Coalesces bursts (console spam, favicon + title) into one tabs event per project. */
export const BROWSER_EMIT_COALESCE_MS = 60;
/**
 * IDX-65 dev-server detection: LISTENING TCP ports owned by a process whose folder (or an ancestor's, below IDX) is in
 * the project, that answer HTTP. Never printed text. `ignoreCommands`: tool daemons that start in a project folder
 * (Claude Code plugin workers such as the claude-mem viewer on :37701) are never a project's dev server.
 */
export const DEV_SERVER = {
  /** While a window shows the list. */
  scanIntervalMs: 3_000,
  /** With no window showing it. */
  idleScanIntervalMs: 30_000,
  /** A listener that does not answer HTTP is asked again after this, doubling up to the max. */
  probeRetryMs: 3_000,
  probeRetryMaxMs: 60_000,
  execTimeoutMs: 2_500,
  probeTimeoutMs: 2_000,
  maxAncestors: 4,
  /** `node --inspect` with no port listens here: a debugger endpoint, never a dev server. */
  inspectorDefaultPort: 9229,
  /** lsof / ps output cap (bytes). */
  execMaxBytes: 8_388_608,
  ignoreCommands: ['/.claude/plugins/', 'claude-mem', '/.claude/hooks/'],
  /** IDX-735 Stop: SIGTERM to that exact process tree by pid, then SIGKILL for what is still alive after this grace. */
  stopGraceMs: 3_000,
  stopPollMs: 150,
  /** IDX-735: how far up the process tree the chat that started a server is looked for (chat CLI, shell, pnpm, node is about 6). */
  chatChainMax: 32,
} as const;
/** "Open in Chrome": the app name `open -a` takes. */
export const CHROME_APP_NAME = 'Google Chrome';
/** ⌘⇧V "paste last screenshot": newest image in the macOS screenshot folder, no older than this. */
export const SCREENSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SCREENSHOT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;
/** Pasted clipboard images are written as PNG under `<data dir>/<this>/<uuid>.png` (and previewable). */
export const CLIPBOARD_IMAGE_DIR = COMPOSER.imageStoreDir;
/**
 * IDX-224: byte offsets of the pixel size in an image header, so a size is read without decoding (nativeImage reports points
 * for a `@2x` file name and cannot read some files). `minBytes` is how many leading bytes the format needs.
 */
export const IMAGE_HEADER = {
  png: { minBytes: 24, width: 16, height: 20 },
  gif: { minBytes: 10, width: 6, height: 8 },
  bmp: { minBytes: 26, width: 18, height: 22 },
  /** RIFF/WEBP: the chunk name sits at 12; VP8X (24-bit width-1 / height-1), VP8L (14-bit packed), VP8 (lossy, 14-bit). */
  webp: { minBytes: 30, chunk: 12, vp8x: { width: 24, height: 27 }, vp8l: 21, mask14: 0x3fff, bits14: 14, vp8: { width: 26, height: 28 } },
  /** JPEG: after FFD8, segments `FF <marker> <len16> …`; a start-of-frame segment holds height at +5 and width at +7. */
  jpeg: { prefix: 0xff, soi: 0xd8, tem: 0x01, rstFirst: 0xd0, rstLast: 0xd7, minBytes: 4, firstSegment: 2, frameHeight: 5, frameWidth: 7, segmentOverhead: 2, lengthAt: 2, scanTail: 9 },
} as const;
/** JPEG start-of-frame markers (hex, one byte each) and the PNG signature. */
export const IMAGE_SOF_MARKERS = 'c0c1c2c3c5c6c7c9cacbcdcecf';
export const PNG_SIGNATURE_HEX = '89504e470d0a1a0a';
/** electron-updater's "the release feed has no published release yet" error: an expected state, logged as INFO. */
export const UPDATE_NO_RELEASE = { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS', message: 'No published versions' } as const;

// APP_ICON and DEV_ELECTRON_APP live in config.ts (scripts run by plain Node import them); re-exported here.
export { APP_ICON, DEV_ELECTRON_APP, UPDATE_NOTES_URL, ROLLBACK } from './config.js';

/**
 * IDX-41: Info.plist strings macOS shows the user. Electron's defaults ("This app needs access to the camera",
 * "Copyright © 2026 IDX") read as unfinished; IDX only touches camera/mic/Bluetooth when a page in its built-in
 * browser asks.
 */
export const MAC_BUNDLE_INFO = {
  copyright: ABOUT.copyright,
  usage: {
    NSCameraUsageDescription: 'A web page open in the built-in browser wants to use the camera.',
    NSMicrophoneUsageDescription: 'A web page open in the built-in browser wants to use the microphone.',
    NSAudioCaptureUsageDescription: 'A web page open in the built-in browser wants to capture audio.',
    NSBluetoothAlwaysUsageDescription: 'A web page open in the built-in browser wants to connect to a Bluetooth device.',
    NSBluetoothPeripheralUsageDescription: 'A web page open in the built-in browser wants to connect to a Bluetooth device.',
    // IDX-209: plain words for the questions macOS asks in IDX's name. Without these macOS shows its generic text, or
    // (Apple Events, Local Network) never asks at all and silently refuses.
    NSAppleEventsUsageDescription: 'IDX lets your agents control other Mac apps, such as System Events, only when you allow it in Settings.',
    NSDesktopFolderUsageDescription: 'IDX and your agents need to read your Desktop folder when a project or file lives there.',
    NSDocumentsFolderUsageDescription: 'IDX and your agents need to read your Documents folder when a project or file lives there.',
    NSDownloadsFolderUsageDescription: 'IDX and your agents need to read your Downloads folder when you ask them to work on a downloaded file.',
    NSRemovableVolumesUsageDescription: 'IDX and your agents need to read a USB drive or SD card when a project or file lives on it.',
    NSNetworkVolumesUsageDescription: 'IDX and your agents need to read a network drive when a project or file lives on it.',
    NSLocalNetworkUsageDescription: 'IDX and your agents need to reach other devices on your network, such as a dev server on another computer.',
  },
  /**
   * IDX-390: without a document type the Dock icon refuses a folder dragged onto it. Alternate rank: IDX is offered in
   * "Open With" for a folder but never becomes the default handler (Finder keeps opening folders itself).
   */
  documentTypes: [{ CFBundleTypeName: 'Folder', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', LSItemContentTypes: ['public.folder'] }],
  /** IDX-209: hardened-runtime entitlements the signed app must carry (build/entitlements.mac.plist; tested in packaging.test.ts). */
  entitlements: [
    'com.apple.security.cs.allow-jit',
    'com.apple.security.cs.allow-unsigned-executable-memory',
    'com.apple.security.cs.allow-dyld-environment-variables',
    'com.apple.security.automation.apple-events',
    'com.apple.security.device.camera',
    'com.apple.security.device.audio-input',
  ],
} as const;

/** IDX-226: a failure reason shown to the user is cut to this many characters. */
export const UPDATE_REASON_MAX = 160;
export const UPDATE_PREFS_FILE = 'update-prefs.json';
/** IDX-226: the config key (in UPDATE_PREFS_FILE) holding the version the user chose to skip; only a newer one is offered again. */
export const UPDATE_SKIPPED_KEY = 'update.skippedVersion';

/** IDX-41: how update checks answer outside Settings (`name` = the running product name, `v` = a version). */
export const UPDATE_NOTICE = {
  currentTitle: "You're up to date",
  currentBody: (name: string, v: string) => `${name} ${v} is the newest version available.`,
  downloadingTitle: (name: string, v: string) => `${name} ${v} is available`,
  downloadingBody: "It's downloading now. You'll be asked to restart when it's ready.",
  failedTitle: "Couldn't check for updates",
  disabledTitle: (name: string) => `${name} doesn't update itself`,
  disabledBody: 'This is a development build. Rebuild it from source to get changes.',
  readyTitle: (name: string, v: string) => `${name} ${v} is ready`,
  readyBody: (name: string) => `Restart ${name} to finish updating.`,
  restartButton: 'Restart to Update',
  okButton: 'OK',
  notesButton: 'Release Notes',
  laterButton: 'Later',
  skipButton: 'Skip This Version',
  readyDialogBody: (name: string) => `Restart ${name} to finish updating.`,
  /** The menu item follows the update state (IDX-226). */
  menuCheck: 'Check for Updates…',
  menuChecking: 'Checking for Updates…',
  menuDownloading: (v: string, percent: number) => `Downloading ${v} (${percent}%)…`,
  menuRestart: (v: string) => `Restart to Update to ${v}…`,
  menuRetry: 'Retry Update Check…',
  menuInstalling: 'Restarting to Update…',
} as const;

/**
 * IDX-48: "Restart to Update" (window pill, notification, Settings) with chats mid-turn asks first, through the same
 * guard as ⌘Q (quit-guard.ts); only the wording differs.
 */
export const UPDATE_RESTART_GUARD = {
  detail: 'Restarting stops them midway. Each one is saved first and marked "Interrupted by restart"; press Continue on it after the restart (or turn on Settings > Chats > Carry on by itself).',
  confirmButton: 'Restart now',
} as const;

/** IDX-1644: "1 helper and 2 background jobs": the live helpers (sub-agents) and background jobs, only the parts above zero. */
const helpersJobsWords = (helpers: number, jobs: number): string =>
  [helpers > 0 ? `${helpers} ${helpers === 1 ? 'helper' : 'helpers'}` : '', jobs > 0 ? `${jobs} background ${jobs === 1 ? 'job' : 'jobs'}` : ''].filter(Boolean).join(' and ');

/**
 * IDX-1558: "Restart to Update" asks inside the app, at once, in a sheet under the button that was pressed (it used to wait for the host and then
 * show a native Mac box). Words only here; the chat list and the "could not check" lines come from QUIT_GUARD.
 */
export const UPDATE_RESTART_SHEET = {
  /** IDX-1636: the menu command the Restart to Update menu item and the ready notification send, so the window's own sheet answers (never a native box). */
  menuCommand: 'update-restart-sheet',
  label: 'Restart to update',
  checking: 'Checking chats\u2026',
  /** IDX-1597: one word for the act, everywhere: Restart. */
  title: (name: string): string => `Restart ${name} now?`,
  /** Titles listed in the sheet; the rest are counted. */
  maxListed: 5,
  /** What a restart does to one chat. A working chat is cut mid-step; it is resumed by itself only while "carry on after a restart" is on. */
  /** ticket 1926: the host's own answer per chat (`restart.preview`); no answer promises nothing. */
  stateWorking: (after: 'carries' | 'tab' | 'stops'): string => ({ carries: 'Continues by itself after', tab: 'Continues when you open its tab', stops: 'Stops mid-step' })[after],
  /** ticket 1926: a command in a terminal tab or behind "!": the restart ends it. */
  stateCommand: 'Running in a terminal \u00b7 stops',
  stateWaiting: 'Still waits for you after',
  /** IDX-1885: a chat that only holds a scheduled job: it cannot fire until the chat's agent runs again. */
  stateScheduled: 'Its scheduled job will not run until this chat starts again',
  /** IDX-1644: an idle chat with helpers or background jobs still running: they are cut. */
  stateHelpers: (helpers: number, jobs: number): string => {
    return `${helpersJobsWords(helpers, jobs)} ${helpers + jobs === 1 ? 'stops' : 'stop'}`;
  },
  more: (n: number) => `and ${n} more`,
  /** IDX-1958: a schedule made in the app that is due soon; it is one row. */
  stateDue: 'Scheduled and due soon. It waits for the app to reopen.',
  /** Only background jobs the app knows will stop (the CLI's own tracked jobs end with it); nothing is said about jobs it does not know. */
  jobsStop: (n: number): string => (n === 1 ? '1 background task will stop' : `${n} background tasks will stop`),
  /** Only when a chat is cut mid-step and does not go on by itself (the row says it otherwise). */
  afterOff: 'The ones that stop mid-step wait for you.',
  restartNow: 'Restart now',
  restartAnyway: 'Restart anyway',
  retry: 'Retry',
  cancel: 'Cancel',
  /** The Cancel of an armed restart (on the update card). */
  armedCancel: 'Cancel',
  /** How often an armed restart asks the host while a chat is still working or waiting, and after a host that did not answer. */
  armedPollMs: 3_000,
  armedRetryMs: 10_000,
} as const;

/**
 * IDX-1597: the update card in the sidebar footer. From the first second it says the update is ready; when it is waiting it says why, from live data.
 * "Updating\u2026" is for files really being prepared (agents, download), never for waiting.
 */
export const UPDATE_READY = {
  title: (version: string): string => `Update ready \u00b7 ${version}`,
  nothing: 'Nothing is running.',
  restartNow: 'Restart now',
  whenFinish: 'When they finish',
  /** IDX-1958: the wish is held and nothing is left to wait for: the person is typing. */
  quiet: 'Restarts at the next quiet moment.',
  /** IDX-1958: what a held restart still waits for, named. Restart now lists all of it. */
  held: (what: readonly string[]): string => `Waiting for ${what[0]}${what.length > 1 ? ` and ${what.length - 1} more` : ''}.`,
  cannotCheck: 'Could not check what is running. Trying again.',
  /** IDX-1735: folds the card away; the footer icon brings it back. */
  later: 'Later',
  /** IDX-1735: local-storage key holding the build the person put off (this window's prefs). */
  putOffKey: 'idx.updateReady.putOff',
  chats: (working: number, waiting: number): string => {
    const part = (n: number, what: string): string => `${n} ${n === 1 ? 'chat' : 'chats'} ${what}`;
    return [working > 0 ? part(working, 'to finish') : '', waiting > 0 ? part(waiting, 'for your answer') : ''].filter(Boolean).join(' and ');
  },
  waiting: (chats: string, jobs: string): string => [chats ? `Waiting for ${chats}.` : '', jobs ? `${jobs}.` : ''].filter(Boolean).join(' '),
  /** IDX-1644: helpers (sub-agents) and background jobs still live; a restart cuts them. */
  helpersJobs: (helpers: number, jobs: number): string => {
    return `${helpersJobsWords(helpers, jobs)} ${helpers + jobs === 1 ? 'is' : 'are'} still working`;
  },
  /** IDX-1644: the running list has not answered (or failed): never read as "nothing is running". */
  unknown: 'Checking what is running\u2026',
  /** ticket 1926: commands in terminal tabs and behind "!". */
  commands: (n: number): string => (n === 1 ? '1 terminal command will stop' : `${n} terminal commands will stop`),
  restarting: 'Restarting\u2026',
} as const;

/** IDX-41: menu commands that reach a window before its renderer subscribes are held (bounded), not dropped. */
export const MENU_COMMAND_QUEUE_MAX = 8;

/** IDX-41: the Help menu every Mac app has (macOS adds its own search field to it). `name` = the running product name. */
export const HELP_MENU = {
  website: (name: string) => `${name} Website`,
  whatsNew: (name: string) => `What\u2019s New in ${name}`,
  releaseNotes: 'Release Notes',
  releaseNotesUrl: 'https://github.com/emberyard/idx-releases/releases',
  reportIssue: 'Report an Issue…',
  diagnostics: 'Diagnostics',
} as const;

/** IDX-41: ⌘Q while chats are mid-turn asks first (quitting stops the host, which ends those turns). */
export const QUIT_GUARD = {
  /** ticket 1863: how long a confirmed "Restart to update" lets the quit it causes go through without asking again. */
  installConsentMs: 2 * 60_000,
  /** How long quit waits for the host to list the chats. No answer is never "quit": the user is asked (ticket 385). */
  checkTimeoutMs: 5_000,
  stateWorking: 'working',
  stateWaiting: 'waiting for you',
  /** IDX-1885: a chat that only holds a scheduled job. */
  stateScheduled: 'waiting for a scheduled job',
  /** IDX-1958: a quit with nothing working, but a schedule made in the app is due soon. */
  dueMessage: 'A scheduled job is due soon.',
  dueDetail: 'It runs only while the app is open.',
  dueRow: (title: string): string => `${title} (scheduled, due soon)`,
  /** IDX-1958: a terminal or "!" command a held restart waits for; a long one is cut to `commandMax` characters. */
  commandRow: (command: string): string => `${command.length > 40 ? `${command.slice(0, 40)}\u2026` : command} (terminal command)`,
  unknownMessage: 'IDX could not check whether chats are running.',
  unknownDetail: 'A chat may be working or waiting for you. Quitting stops it midway.',
  /** IDX-1644: a chat that is idle but still has helpers or background jobs running; a quit or restart cuts them. */
  stateHelpers: (helpers: number, jobs: number): string => {
    return `${helpersJobsWords(helpers, jobs)} running`;
  },
  /** Titles listed in the dialog; the rest are counted. */
  maxListed: 5,
  message: (n: number) => (n === 1 ? 'A chat is working or waiting for you.' : `${n} chats are working or waiting for you.`),
  detail: 'Quitting stops them midway. IDX saves where each one was first and marks it "Interrupted by restart"; after reopening, press Continue on it (or turn on Settings > Chats > Carry on by itself).',
  /** IDX-1604: what a quit or restart does NOT stop: detached jobs and agents that run on their own, one line, never a list (ticket 1911): nothing happens to them. */
  keepsRunning: (n: number): string => (n === 1 ? '1 other program your chats started keeps running.' : `${n} other programs your chats started keep running.`),
  /** IDX-422: how long quit / restart waits for the host to write the run-state snapshot. A slow host never blocks the quit. */
  snapshotTimeoutMs: 3_000,
  quitButton: 'Quit Anyway',
  cancelButton: 'Cancel',
} as const;

/**
 * IDX-51: Settings ▸ Data and about ▸ "Remove all IDX data…" and Help ▸ "Uninstall IDX…". Every place IDX writes
 * on disk, relative to the user's home (`{appId}`, `{productName}` filled in per flavour). The data folder itself
 * (userData) is added at run time, since IDX_DATA_DIR can move it. Sources: docs/uninstall.md.
 */
export const DATA_REMOVAL = {
  /** Help ▸ Uninstall IDX… → renderer opens Settings ▸ Data and about. */
  menuCommand: 'show-data-settings',
  menuLabel: (name: string) => `Uninstall ${name}…`,
  /** Library paths outside the data folder (home-relative). Absent ones are skipped. */
  libraryPaths: [
    { path: 'Library/Preferences/{appId}.plist', label: 'Preferences' },
    { path: 'Library/Saved Application State/{appId}.savedState', label: 'Saved window state (macOS)' },
    { path: 'Library/Caches/{appId}', label: 'System cache' },
    { path: 'Library/Caches/{appId}.ShipIt', label: 'Update installer state (Squirrel)' },
    // Shared name across flavours, but only the prod app downloads updates (dev has no feed): never listed for dev.
    { path: 'Library/Caches/{updaterCacheDir}', label: 'Downloaded updates', prodOnly: true },
    { path: 'Library/HTTPStorages/{appId}', label: 'Network storage (macOS)' },
    { path: 'Library/WebKit/{appId}', label: 'WebKit storage (macOS)' },
  ],
  /**
   * electron-updater's download cache folder (`updaterCacheDirName` in app-update.yml): electron-builder derives it
   * from the desktop package name `@idx/desktop` (sanitised, lower-cased, + "-updater"). Same for both flavours.
   */
  updaterCacheDir: '@idxdesktop-updater',
  /** Electron safeStorage's login-Keychain item: service "<app name> Safe Storage", account "<app name> Key". */
  keychainService: (productName: string) => `${productName} Safe Storage`,
  keychainAccount: (productName: string) => `${productName} Key`,
  /** The cleanup waits this long for IDX to finish quitting; still running after that, nothing is deleted. */
  quitWaitSeconds: 120,
  /** A confirmed removal stays armed this long; a quit cancelled at the running-chats prompt then removes nothing. */
  armSeconds: 60,
  pollSeconds: 0.2,
  /** `security delete-generic-password` removes one match per call; this caps the loop. */
  keychainMaxItems: 5,
  /**
   * A data folder other than the default `~/Library/Application Support/<IDX|IDX-dev>` (IDX_DATA_DIR) is only removed
   * when its name is exactly the default name or it already holds one of these IDX files.
   */
  dataDirMarkers: ['idx.db', 'host.json', 'secrets.key'],
  /** Absolute tool paths the cleanup script runs (tests swap in fakes). */
  bins: { sh: '/bin/sh', security: '/usr/bin/security', defaults: '/usr/bin/defaults' },
  copy: {
    section: 'Data & privacy',
    button: (name: string) => `Remove all ${name} data…`,
    title: (name: string) => `Remove all ${name} data?`,
    body: (name: string) => `${name} quits, then deletes everything below. Chats, files of chats with no project, settings, saved keys and logs cannot be recovered. The app itself stays in Applications.`,
    /** The confirm button stays disabled until the product name is typed. */
    typeToConfirm: (name: string) => `Type ${name} to confirm`,
    confirm: 'Quit and remove',
    failed: (name: string) => `${name} data wasn't removed`,
    /** Removal never goes through the "chats are running" quit prompt: it is refused until they finish. */
    running: (n: number) => `${n} chat${n === 1 ? ' is' : 's are'} still running. Stop ${n === 1 ? 'it' : 'them'} first, then remove the data.`,
    keychainItem: (service: string) => `Keychain item "${service}"`,
    /** A data folder that is not the usual one and holds none of this app's files cannot be listed. */
    listFailedTitle: "Couldn't list your data",
    listFailedBody: 'Use the usual data folder, or a folder that already holds this app\'s files, then try again.',
  },
} as const;

/** IDX-67: dev builds only — saves the Report bundle here instead of ~/Downloads (live checks on a scratch instance). */
export const ENV_DOWNLOADS_DIR = 'IDX_DOWNLOADS_DIR';
/** IDX-67: dev builds only — `1` exposes main-process fault injection (`globalThis.__idxObs`) for a live check. */
export const ENV_TEST_OBS_HOOK = 'IDX_TEST_OBS_HOOK';
/** IDX-67: a crashed process's minidump is written asynchronously; the dump scan runs this long after the event. */
export const OBS_DUMP_SCAN_DELAY_MS = 3_000;
/** IDX-67: each host call the Report bundle makes gives up after this long (a stuck host never blocks the bundle). */
export const OBS_HOST_CALL_TIMEOUT_MS = 3_000;

/**
 * IDX-1333 (security review 22 Nov, finding 4): what main never hands to `shell.openPath`, which on macOS RUNS a bundle or a script
 * instead of showing it. A path that is, or is inside, one of these (after symlinks are resolved) is revealed in Finder instead.
 */
export const OPEN_PATH_SAFETY = {
  /** Lower-case extensions macOS launches, installs or runs on open: bundles, installers, disk images, scripts, automations. */
  runnableExtensions: [
    '.app', '.command', '.terminal', '.tool', '.pkg', '.mpkg', '.dmg', '.workflow', '.action', '.scpt', '.scptd', '.applescript', '.jar',
    '.sh', '.zsh', '.bash',
    // Also launched on open: Finder link files that open their target, panes and profiles that install themselves.
    '.fileloc', '.inetloc', '.webloc', '.prefpane', '.mobileconfig',
  ],
  /**
   * IDX-1410: plain text with no app of its own on macOS (`''` = no extension): a job's `b85740z0m.output` made macOS ask "There is no
   * application set to open the document". These open in the default text editor (`open -t`), never through the type lookup. `.log` is
   * not here: macOS has an app for it (Console, or the one the person chose). IDX-1419: `.jsonl` / `.ndjson` (IDX's own logs) have none.
   */
  plainTextExtensions: ['', '.output', '.out', '.stdout', '.stderr', '.err', '.trace', '.jsonl', '.ndjson'],
  /** A regular file with the execute bit runs in Terminal unless its extension names a document; these do not run. */
  documentExtensions: [
    '.txt', '.md', '.markdown', '.rtf', '.pdf', '.html', '.htm', '.css', '.json', '.jsonl', '.yaml', '.yml', '.toml', '.xml', '.csv', '.tsv', '.log',
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.heic', '.avif', '.bmp', '.ico', '.tif', '.tiff',
    '.mp4', '.mov', '.m4v', '.webm', '.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg',
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.c', '.h', '.cpp', '.hpp', '.go', '.rs', '.java', '.kt', '.swift', '.sql', '.ini', '.conf', '.env',
    '.lock', '.diff', '.patch', '.docx', '.xlsx', '.pptx', '.key', '.numbers', '.pages', '.zip', '.tar', '.gz', '.tgz',
  ],
} as const;

/**
 * IDX-1336: a packaged app loads its own UI from `idx-app://app/index.html` (the built renderer in Resources/renderer), not file://,
 * so Electron's GrantFileProtocolExtraPrivileges fuse can be off. Standard + secure: one origin, relative module scripts, fetch and
 * workers work as on https. Served on the app windows' session only, GET/HEAD, files under the renderer folder only.
 */
export const APP_SCHEME = {
  scheme: 'idx-app',
  host: 'app',
  entry: 'index.html',
  /** An empty page with no script: the one-time copy of the window's localStorage from the old file:// origin runs on it. */
  migratePage: 'origin-migrate.html',
  /** Written in the data folder once the copy is done (or there was nothing to copy). */
  migratedMarker: 'renderer-origin-migrated',
  /** The old page's origin as Chromium keys its storage. */
  legacyOrigin: 'file://',
} as const;

/**
 * IDX-1333 (security review 22 Nov, finding 3): a local HTML page from chat loads in the Browser panel through this scheme, not file://,
 * `idx-page://<token>/<absolute path>` (IDX-1357: the path mirrors file://): one random token per folder, so pages in different folders are different origins.
 */
export const LOCAL_PAGE = {
  scheme: 'idx-page',
  /** Files that load through the scheme. Other local files (images, PDF, text) stay plain file:// views and run no script. */
  pageExtensions: ['.html', '.htm', '.xhtml', '.shtml', '.svg', '.xml'],
  /** Served types; anything else goes out as application/octet-stream (with nosniff, so it never runs as script or a page). */
  contentTypes: {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.shtml': 'text/html; charset=utf-8', '.xhtml': 'application/xhtml+xml',
    '.xml': 'application/xml', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.cjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
    '.wasm': 'application/wasm', '.pdf': 'application/pdf',
  } as Readonly<Record<string, string>>,
  fallbackContentType: 'application/octet-stream',
  /** IDX-1342: bytes read from the start of a file to spot a private key under any name (PEM and OpenSSH keys start with their header). */
  sniffBytes: 512,
  /**
   * IDX-1357: the host that names a local file by its absolute path before its folder has a token. A served page's `file:///x` addresses are
   * rewritten to `idx-page://file/x` (Chromium refuses file:// from any other origin), and a request there is redirected to the file's own
   * folder origin, or refused. Nothing is ever served from this host.
   */
  routerHost: 'file',
  /**
   * IDX-1357, IDX-1359: served markup and css whose ADDRESSES get rewritten (larger files go out unchanged). Only addresses: the attributes
   * below and css url()/@import. Visible text, script text and JSON stay as written; an address a script sets at run time is mapped by the
   * pane's isolated-world preload (src/preload/page-addresses.ts) instead.
   */
  rewriteTypes: ['text/html', 'application/xhtml+xml', 'image/svg+xml', 'text/css'],
  rewriteMaxBytes: 32 * 1024 * 1024,
  /** IDX-1359: HTML/SVG attributes that carry addresses (style: only its url() values). */
  addressAttributes: ['src', 'href', 'srcset', 'imagesrcset', 'poster', 'data', 'action', 'xlink:href', 'style'],
  /**
   * IDX-1359 (review of #1314, findings 3 and 7): system and app-data locations a page of another folder never embeds, by path prefix.
   * The temp folders (where tests and scratch runs live) are the only exceptions under /private and /var. Under home: ~/Library except
   * ~/Library/Caches. Other users' homes (siblings of the home folder) are refused too.
   */
  systemPrefixes: ['/Library', '/System', '/Applications', '/private', '/var', '/etc', '/usr', '/bin', '/sbin', '/dev', '/cores'],
  systemExceptions: ['/private/tmp', '/private/var/folders', '/tmp', '/var/folders'],
  homeSystemFolder: 'Library',
  homeSystemException: 'Library/Caches',
  /**
   * IDX-1357: what a local page may embed from ANOTHER folder (redirected to that folder's own origin), by request kind. Only kinds a page
   * cannot read back: a frame is another origin, an image or video taints, a cross-origin stylesheet's rules throw. Scripts (they would run
   * as the page, so a .js anywhere could be read through its globals), fonts (need a CORS grant), fetch/XHR and everything else stay refused.
   */
  crossFolder: {
    mainFrame: 'page', subFrame: 'page', image: 'image', media: 'media', stylesheet: 'css',
  } as Readonly<Record<string, 'page' | 'image' | 'media' | 'css'>>,
  /** IDX-1359: request kinds that EMBED (subject to the allow rule); a main-frame navigation to another folder is refused only at system paths. */
  embedKinds: ['subFrame', 'image', 'media', 'stylesheet'],
  /** IDX-1359: a gate approval the protocol handler has not used within this time is dropped (the request never came). */
  approvalTtlMs: 60_000,
  /**
   * IDX-1360 (L2-1): a local page's navigation to another folder's page goes only after a real click on a link to that address, which the
   * pane preload reports (Electron's will-navigate carries no gesture). A click counts this long; the view waits up to clickWaitMs for its
   * message (it travels apart from the navigation), polling every clickPollMs. At most clickKeep clicks are kept.
   */
  clickValidMs: 2000,
  clickWaitMs: 300,
  clickPollMs: 20,
  clickKeep: 8,
  clickUrlMaxChars: 8192,
  /** IDX-1360: a cross-folder page load the gate noted waits this long for its document's preload to ask (it asks at document start). */
  markTtlMs: 30_000,
  /** Script stays on (reports need it); the page can still load web css, fonts and images, but cannot fetch, post or open sockets to another origin. */
  csp: "connect-src 'self'; form-action 'self'; base-uri 'self'; object-src 'none'",
} as const;
