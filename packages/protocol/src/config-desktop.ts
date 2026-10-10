/**
 * Desktop shell (apps/desktop) constants.
 * Lives in its own file while subsystem A owns config.ts; folded into config.ts at merge.
 * Browser-safe: no node built-ins.
 */

// PRODUCT_NAME / APP_ID are defined in config.ts on the A branch with these exact values.
// Duplicated here only because config.ts does not exist on this branch yet; drop these two at merge.
/** Front-facing product name. Everything user-visible reads this. */
export const PRODUCT_NAME = 'IDX';
/** Bundle id. Not user-visible. */
export const APP_ID = 'dev.emberyard.idx';

/** Data folder under ~/Library/Application Support (= DATA_DIR_NAME in config.ts). Fixed so a rename never moves data. */
export const DESKTOP_DATA_DIR_NAME = 'IDX';
/** Lockfile the host writes in its data root (= idxPathsFromRoot().lockfile basename). */
export const HOST_LOCKFILE_NAME = 'host.json';
/** Env var the host reads for its data root (= ENV_DATA_DIR in config.ts). */
export const HOST_DATA_DIR_ENV = 'IDX_DATA_DIR';
export const HOST_START_TIMEOUT_MS = 15_000;
export const HOST_LOCK_POLL_MS = 100;
export const HOST_PING_INTERVAL_MS = 5_000;
export const HOST_PING_TIMEOUT_MS = 2_000;
export const HOST_PING_MAX_MISSES = 3;
export const HOST_RESTART_BASE_MS = 500;
export const HOST_RESTART_MAX_MS = 30_000;
export const HOST_STABLE_RESET_MS = 60_000;
export const HOST_STOP_GRACE_MS = 5_000;
export const HOST_RECONNECT_DELAY_MS = 1_000;
export const HOST_RPC_TIMEOUT_MS = 30_000;
export const TOP_BAR_HEIGHT_PX = 52;
export const TRAFFIC_LIGHT_POSITION = { x: 16, y: 19 } as const;
export const WINDOW_DEFAULT_SIZE = { width: 1440, height: 900 } as const;
export const WINDOW_MIN_SIZE = { width: 720, height: 480 } as const;
export const WINDOW_SAVE_DEBOUNCE_MS = 400;
export const DRAG_DROP_GRACE_MS = 150;
export const UPDATE_CHECK_DELAY_MS = 5_000;
export const UPDATE_PERIODIC_CHECK_MS = 4 * 60 * 60 * 1000;
export const UPDATE_INSTALL_DELAY_MS = 3_000;
export const UPDATE_RETRY_BACKOFF_MS = [2_000, 8_000, 20_000] as const;
/** Renderer Vite dev server (port = RENDERER_DEV_PORT in config.ts). */
export const RENDERER_DEV_URL_DEFAULT = 'http://localhost:5733';
export const BROWSER_HOME_URL = 'about:blank';
export const BROWSER_SEARCH_URL = 'https://duckduckgo.com/?q=';
/** Loopback address the host binds (= HOST_BIND_ADDRESS in config.ts). */
export const HOST_BIND_ADDRESS_DESKTOP = '127.0.0.1';
/** ⌘⇧V "paste last screenshot": newest image in the macOS screenshot folder, no older than this. */
export const SCREENSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SCREENSHOT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'] as const;
