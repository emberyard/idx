/**
 * Desktop shell (apps/desktop) constants.
 * Lives in its own file while subsystem A owns config.ts; folded into config.ts at merge.
 * Browser-safe: no node built-ins.
 */

import { LAYOUT, RENDERER_DEV_PORT } from './config.js';

// PRODUCT_NAME, APP_ID, DATA_DIR_NAME, ENV_DATA_DIR, HOST_BIND_ADDRESS, hostUrl() and the lockfile path
// (idxPathsFromRoot) live in config.ts; only desktop-specific values are here.

export const HOST_START_TIMEOUT_MS = 15_000;
export const HOST_LOCK_POLL_MS = 100;
export const HOST_PING_INTERVAL_MS = 5_000;
export const HOST_PING_TIMEOUT_MS = 3_000;
export const HOST_PING_MAX_MISSES = 3;
export const HOST_RESTART_BASE_MS = 500;
export const HOST_RESTART_MAX_MS = 30_000;
export const HOST_STABLE_RESET_MS = 60_000;
export const HOST_STOP_GRACE_MS = 5_000;
export const HOST_RECONNECT_DELAY_MS = 1_000;
export const HOST_RPC_TIMEOUT_MS = 30_000;
export const TOP_BAR_HEIGHT_PX = 52;
export const TRAFFIC_LIGHT_POSITION = { x: 16, y: 19 } as const;
/** Work area assumed when no display is known; a new window is `LAYOUT.window.defaultFraction` of the real work area. */
export const WINDOW_DEFAULT_SIZE = { width: 1440, height: 900 } as const;
export const WINDOW_MIN_SIZE = { width: LAYOUT.window.minWidth, height: LAYOUT.window.minHeight } as const;
export const WINDOW_SAVE_DEBOUNCE_MS = 400;
/** IDX-30: first window's id + bounds (in the data dir), so the next launch opens it before the host is up. */
export const WINDOW_HINT_FILE = 'window-hint.json';
export const DRAG_DROP_GRACE_MS = 150;
export const UPDATE_CHECK_DELAY_MS = 5_000;
export const UPDATE_PERIODIC_CHECK_MS = 4 * 60 * 60 * 1000;
export const UPDATE_INSTALL_DELAY_MS = 3_000;
export const UPDATE_RETRY_BACKOFF_MS = [2_000, 8_000, 20_000] as const;
/** Renderer Vite dev server. */
export const RENDERER_DEV_URL_DEFAULT = `http://localhost:${RENDERER_DEV_PORT}`;
/** Dev override for the renderer URL. */
export const ENV_RENDERER_URL = 'IDX_RENDERER_URL';
/** Dev/test override: run the host with this Node binary instead of Electron-as-Node. */
export const ENV_HOST_NODE = 'IDX_HOST_NODE';
/** startApp shows the "host failed to start" dialog after this long without a ready host. */
export const HOST_FIRST_READY_TIMEOUT_MS = 20_000;
/** Last host stderr/stdout lines kept for that dialog. */
export const HOST_OUTPUT_TAIL_LINES = 20;
export const BROWSER_HOME_URL = 'about:blank';
export const BROWSER_SEARCH_URL = 'https://duckduckgo.com/?q=';
/** ⌘⇧V "paste last screenshot": newest image in the macOS screenshot folder, no older than this. */
export const SCREENSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SCREENSHOT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;
/** Pasted clipboard images are written as PNG under `<data dir>/<this>/<uuid>.png` (and previewable). */
export const CLIPBOARD_IMAGE_DIR = 'screenshots';
/** electron-updater's "the release feed has no published release yet" error: an expected state, logged as INFO. */
export const UPDATE_NO_RELEASE = { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS', message: 'No published versions' } as const;
