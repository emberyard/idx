/**
 * IDX-1859: a window that outlives an app update still asks for the old file names of its lazy pieces (a panel, a page). The
 * files are gone, so the piece never loads and the panel shows an error. The cure is one reload of the window (drafts and sent
 * messages are kept per window, so nothing typed is lost). Guarded so a piece that is really missing cannot loop. Browser-safe.
 */
export const STALE_CHUNK = {
  /** One automatic reload per this long (ms). A second failure inside it shows the error with the button instead. */
  reloadWindowMs: 60_000,
  /** Automatic reloads per window session at most; after that a still-missing piece shows the error with its button (no endless reloads). */
  maxAutoReloads: 2,
  /** sessionStorage key holding the time of the last automatic reload and how many there were (`<ms>:<count>`). */
  stampKey: 'idx.staleChunk.reloadedAt',
  /** Error text fragments (lower case) that mean a lazy piece could not be fetched. */
  patterns: [
    'failed to fetch dynamically imported module',
    'importing a module script failed',
    'error loading dynamically imported module',
    'unable to preload css',
    'chunkloaderror',
    'loading chunk',
  ],
  copy: {
    reloadView: 'Reload view',
    reloadWindow: 'Reload window',
  },
} as const;
