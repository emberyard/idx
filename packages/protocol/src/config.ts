/**
 * Every IDX constant lives here (CLAUDE.md rule).
 * Browser-safe: must not import node built-ins (enforced by test/surface.test.ts).
 */

/** Front-facing product name. Everything user-visible reads this; never hardcode the display name. */
export const PRODUCT_NAME = 'IDX';
/** Software codename / bundle id. Not user-visible. */
export const APP_ID = 'dev.emberyard.idx';
/** Data folder name under ~/Library/Application Support. Fixed codename so renaming the product never moves data. */
export const DATA_DIR_NAME = 'IDX';
export const PROTOCOL_VERSION = 1;

export const HOST_BIND_ADDRESS = '127.0.0.1';
/** 0 = the OS picks a free port; the real port is published in the lockfile. */
export const HOST_PORT = 0;
export const RENDERER_DEV_PORT = 5733;

/** Spec §8: the N most recent Claude sessions resume eagerly on host start. */
export const EAGER_RESUME_COUNT = 8;
export const RPC_TIMEOUT_MS = 30_000;
export const MESSAGE_PAGE_SIZE = 200;
export const SANDBOX_SLUG_MAX = 60;
export const DEFAULT_PROFILE_ID = 'personal';
export const DEFAULT_SESSION_TITLE = 'New session';
/** Bytes of entropy in the host's WebSocket token. */
export const HOST_TOKEN_BYTES = 32;

export const ENV_DATA_DIR = 'IDX_DATA_DIR';
export const ENV_FAKE_DRIVER = 'IDX_FAKE_DRIVER';

export interface IdxPaths {
  readonly root: string;
  readonly db: string;
  readonly lockfile: string;
  readonly sandboxes: string;
  readonly logs: string;
}

const joinPath = (...parts: string[]): string => parts.join('/').replace(/\/{2,}/g, '/');

export function idxPathsFromRoot(root: string): IdxPaths {
  const r = root.length > 1 ? root.replace(/\/+$/, '') : root;
  return {
    root: r,
    db: joinPath(r, 'idx.db'),
    lockfile: joinPath(r, 'host.json'),
    sandboxes: joinPath(r, 'sandboxes'),
    logs: joinPath(r, 'logs'),
  };
}

export function idxPaths(home: string): IdxPaths {
  return idxPathsFromRoot(joinPath(home, 'Library', 'Application Support', DATA_DIR_NAME));
}

export function hostUrl(port: number, token: string): string {
  return `ws://${HOST_BIND_ADDRESS}:${port}/?token=${encodeURIComponent(token)}`;
}
