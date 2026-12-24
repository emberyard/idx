/**
 * ticket 1867: low disk space. One check in the host, one calm notice, and what the app itself keeps. Browser-safe.
 * Nothing here deletes or moves anything.
 */

const gb = (bytes: number): string => `${bytes >= 10e9 ? Math.round(bytes / 1e9) : (bytes / 1e9).toFixed(1)} GB`;

export const DISK_SPACE = {
  /** Free space under this: one notice, and the chat-file archive stops copying. */
  noticeBytes: 20e9,
  /** Free space under this: the stronger notice. */
  strongBytes: 5e9,
  firstCheckMs: 60_000,
  checkEveryMs: 10 * 60_000,
  /** The app's own sizes are measured again only after this long. */
  sizesMaxAgeMs: 60 * 60_000,
  /** A failed write asks for a check at most this often. */
  writeFailedEveryMs: 60_000,
  /** A window shows the same level again only after this long. */
  remindMs: 24 * 60 * 60_000,
  /** The largest parts named in the notice. */
  parts: 3,
  /** ticket 1967: the most files the on-screen size walk counts (it runs in the background). */
  maxEntries: 2_000_000,
  /** A part under this is not listed on screen. */
  smallestShownBytes: 1e6,
  /** Top-level names in the data folder, in plain words. Anything else is "other files". */
  folders: {
    sandboxes: 'scratch folders', 'usage-archive': 'saved chat files', backups: 'backups', snapshots: 'undo snapshots',
    screenshots: 'screenshots', 'chat-copies': 'chat copies', 'try-n-ways': 'chat copies', 'copy-keep': 'files kept from removed copies', outputs: 'files your chats made', 'idx.db': 'chats database', 'idx.db-wal': 'chats database',
    'idx.db-shm': 'chats database', logs: 'logs', diagnostics: 'error records', crashes: 'crash reports',
  } as Readonly<Record<string, string>>,
  otherFolder: 'other files',
  copy: {
    /** ticket 1967: Settings > Data, the sizes by part. */
    section: 'Space used',
    total: 'All data',
    reveal: 'Show the data folder in Finder',
    measuring: 'Measuring…',
    title: (freeBytes: number, strong: boolean): string => (strong ? `This Mac is almost out of disk space: ${gb(freeBytes)} free` : `Disk space is getting low: ${gb(freeBytes)} free`),
    body: (appBytes: number | null, parts: ReadonlyArray<{ label: string; bytes: number }>): string => (appBytes === null
      ? 'Free some space so new messages and backups can be saved.'
      : `This app keeps about ${gb(appBytes)}${parts.length ? ` (${parts.map((p) => `${p.label} ${gb(p.bytes)}`).join(', ')})` : ''}. Free some space so new messages and backups can be saved.`),
    open: 'See what takes space',
    /** Shown on a message whose row could not be written. */
    notSaved: 'Not saved on this Mac. It will be gone after a restart. Check free disk space.',
    archivePaused: 'Disk space is low, so new agent chat files are not being copied. Files already archived stay.',
    changeLimit: 'Change the limit',
  },
} as const;

/** ticket 1967: the data folder's sizes by part, largest first, from the sizes of its top-level names. One naming for every screen. */
export function diskParts(top: Readonly<Record<string, number>>): { total: number; parts: Array<{ label: string; bytes: number }> } {
  const by = new Map<string, number>();
  let total = 0;
  for (const [name, bytes] of Object.entries(top)) {
    const label = DISK_SPACE.folders[name] ?? DISK_SPACE.otherFolder;
    by.set(label, (by.get(label) ?? 0) + bytes);
    total += bytes;
  }
  return { total, parts: [...by].map(([label, bytes]) => ({ label, bytes })).sort((a, b) => b.bytes - a.bytes) };
}
