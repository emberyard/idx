import { PRODUCT_NAME } from './config.js';

/**
 * IDX-549: database safety. Safe backups of idx.db, the checks at startup, and the Recovery screen. One new file (not
 * config.ts) so parallel work on other tables does not collide. Browser-safe: no node built-ins.
 * Every number here is a default; the one the person can change (how many backups to keep) has Reset in Settings > Data and about.
 */

/** What a startup check found wrong. `shrunk`, `backup-failed` and `restore-failed` are warnings: the person may open anyway. */
export type DbProblemKind =
  | 'empty' | 'missing' | 'not-sqlite' | 'corrupt' | 'newer' | 'shrunk' | 'locked' | 'unreadable' | 'backup-failed' | 'restore-failed'
  /** IDX-550: not a database problem. The host did not say it was ready in time; the same screen shows its last output and Retry. */
  | 'host-silent'
  /** IDX-1444: a warning. The data folder is on iCloud Drive, Dropbox, a network drive or the like, where SQLite can be damaged. */
  | 'synced-folder';

/** The exits of the Recovery screen. An exit that does not apply is left out, never reordered. */
export type RecoveryAction = 'restoreLatest' | 'chooseBackup' | 'startFresh' | 'openAnyway' | 'retry' | 'openFolder' | 'copy' | 'quit';

/** Why a backup was taken. */
export type BackupReason = 'pre-migration' | 'daily' | 'manual' | 'before-restore' | 'maintenance';

export interface BackupInfo {
  /** File name inside the backups folder (also the id the restore actions take). */
  name: string;
  bytes: number;
  /** When it was taken (ms since the epoch, from the file name). */
  createdAt: number;
  reason: BackupReason | 'unknown';
  /** The schema version (PRAGMA user_version) the copy was taken at; null when the name does not say. */
  schema: number | null;
  /** False for a zero-byte or non-SQLite file; such a copy is listed but never offered to restore. */
  usable: boolean;
}

/** What the host writes to `db-problem.json` and prints once when it refuses to start on a database it cannot trust. */
export interface RecoveryReport {
  kind: DbProblemKind;
  /** The technical line (SQLite's own words or the check that failed); shown under Details and copied by Copy details. */
  detail: string;
  /** The data folder and the database file inside it. */
  dataDir: string;
  file: string;
  bytes: number;
  /** PRAGMA user_version of the file when it could be read. */
  schema: number | null;
  /** The newest schema this build knows. */
  appSchema: number;
  at: number;
  appVersion: string | null;
  /** Newest first. */
  backups: BackupInfo[];
  /** IDX-1444: where the data folder really is, for kind `synced-folder`. */
  synced?: SyncedFolderInfo;
}

/** IDX-1444: the data folder's real place when it is synced or shared. */
export interface SyncedFolderInfo {
  /** Plain name: "iCloud Drive", "Dropbox", "a network drive". */
  service: string;
  network: boolean;
  /** The folder's real path (links resolved). */
  realPath: string;
  /** The data folder itself is a link (someone moved it and left a link behind). */
  linked: boolean;
}

/**
 * IDX-1444: the places that copy or share files behind SQLite's back. Paths are relative to the home folder.
 * Sources: Apple (iCloud Drive lives in ~/Library/Mobile Documents; File Provider apps in ~/Library/CloudStorage, macOS 12.3+),
 * the vendors' default folders. Network file systems: the `mount` type names macOS uses.
 */
export const SYNCED_FOLDER = {
  icloudRoot: ['Library', 'Mobile Documents'],
  cloudStorageRoot: ['Library', 'CloudStorage'],
  services: { icloud: 'iCloud Drive', other: 'a cloud storage folder', network: 'a network drive' },
  providers: [
    { prefix: 'Dropbox', service: 'Dropbox', homeFolders: ['Dropbox'] },
    { prefix: 'GoogleDrive', service: 'Google Drive', homeFolders: ['Google Drive'] },
    { prefix: 'OneDrive', service: 'OneDrive', homeFolders: ['OneDrive'] },
    { prefix: 'Box', service: 'Box', homeFolders: ['Box', 'Box Sync'] },
    { prefix: 'Nextcloud', service: 'Nextcloud', homeFolders: ['Nextcloud'] },
    { prefix: 'SynologyDrive', service: 'Synology Drive', homeFolders: ['SynologyDrive', 'Synology Drive'] },
    { prefix: 'MEGA', service: 'MEGA', homeFolders: ['MEGA', 'MEGAsync'] },
    { prefix: 'Sync', service: 'Sync.com', homeFolders: ['Sync'] },
  ],
  /** Network file systems, and FUSE mounts (sshfs, rclone), whose locks are not the disk's. */
  networkTypes: ['smbfs', 'nfs', 'afpfs', 'webdav', 'cifs', 'ftp', 'macfuse', 'osxfuse', 'fuse'],
  mountTimeoutMs: 2000,
} as const;

/** The host's startup line for a database it refuses. Matched by type on stdout; the exit code is `DB_SAFETY.exitCode`. */
export interface DbProblemLine { type: 'db-problem'; report: RecoveryReport }

export const DB_SAFETY = {
  /** Folder under the data folder. */
  backupDir: 'backups',
  filePrefix: 'idx-',
  fileSuffix: '.db',
  /** How many backups are kept (the oldest beyond this are pruned, the only automatic delete). */
  keep: { default: 7, min: 1, max: 60 },
  /**
   * IDX-1443: what survives pruning beyond the newest `keep`. The newest readable copy of each of the newest `schemas`
   * database versions (what Install previous version needs), and the newest pre-migration copy of a version younger
   * than `preMigrationMaxAgeMs`, at most `preMigrationMax` of them (newest first). The newest readable copy overall is
   * never removed. At most keep + schemas + preMigrationMax copies stay. Before this, the newest copy of EVERY version
   * stayed forever (the Nightly moved 38 versions in 31 days: 38 full copies).
   */
  prune: { schemas: 3, preMigrationMaxAgeMs: 7 * 24 * 60 * 60 * 1000, preMigrationMax: 5 },
  /** At most one automatic daily backup per this long, counted from the newest backup of any kind. */
  minIntervalMs: 24 * 60 * 60 * 1000,
  /** While the host runs it looks again this often (the host can stay up for days). */
  checkEveryMs: 60 * 60 * 1000,
  /** Up to this size the startup check is PRAGMA integrity_check; above it quick_check (a full check of a huge file takes minutes). */
  fullCheckMaxBytes: 128 * 1024 * 1024,
  /**
   * IDX-1676: the startup check reads the whole file on the host's one thread before anything else starts (2.3 s at 342 MB, measured 8 Dec 2026; the owner's
   * file is 894 MB). It is skipped when ALL of these hold: the last stop was clean (the marker says so), idx.db has the same size and modified time it had at that
   * stop, there is no write-ahead file with content, the schema is not newer than this build, and a full check passed less than this long ago. Any doubt = the check runs as before.
   * 0 turns the shortcut off.
   */
  startCheckSkipMs: 24 * 60 * 60 * 1000,
  /** A file under this share of its size at the last clean start, and at least `minBytes` then, is a shrunk file: asked, not trusted. */
  shrunk: { ratio: 0.5, minBytes: 1024 * 1024 },
  /** The host exits with this code (EX_CONFIG) when the database needs the person; the desktop does not restart it blindly. */
  exitCode: 78,
  /** A backup needs this many times the database's size free on the disk (checked before it starts). */
  freeSpaceFactor: 2,
  /** Our own `.partial` backup files older than this are stale leftovers and are removed. */
  partialStaleMs: 10 * 60 * 1000,
  /** A `-wal` / `-shm` file the startup check created is removed again when it is no bigger than this. */
  sidecarMaxBytes: 32 * 1024,
  /** Bytes in a megabyte, for the free-space message. */
  mebibyte: 1024 * 1024,
  /** SQLite header: user_version is a big-endian u32 at this byte. */
  sqliteUserVersionOffset: 60,
  /** The first daily-backup check after the host starts. */
  firstCheckDelayMs: 30 * 1000,
  /** The host exits this long after asking stdout to flush, even if the flush never finishes. */
  exitFlushMs: 1000,
  /** Longest backup file name the desktop accepts over IPC. */
  nameMax: 200,
  /** An "open anyway" answer counts for this long and for one start. */
  ackTtlMs: 10 * 60 * 1000,
  /** Ticket 550: unreadable stored rows are remembered (for the quiet notice) up to this many, each reason cut to this many characters. */
  rowProblems: { keep: 50, reasonChars: 160 },
  /** Control files in the data folder. */
  files: {
    marker: 'db-marker.json',
    problem: 'db-problem.json',
    ack: 'db-ack.json',
    restoreRequest: 'db-restore-request.json',
    backupSettings: 'db-backup.json',
  },
  /**
   * `idx.db.<aside>-<stamp>`: a file moved out of the way. Kept for `maxAgeMs`, then pruned (the named backups
   * and the pre-migration copies are the long-term record). A file whose stamp cannot be read is left alone.
   */
  aside: { broken: 'broken', replaced: 'replaced', maxAgeMs: 30 * 24 * 60 * 60 * 1000 },
  /**
   * Large tool outputs and permission inputs only. Conversation text (user and assistant words, thinking) is never
   * removed. `ageMs` is how old a row must be before a large blob may be shortened. `minBytes` ignores small outputs.
   * `conversations` stays off: there is no setting that deletes message text.
   */
  retention: {
    conversations: 'never' as const,
    ageMs: 90 * 24 * 60 * 60 * 1000,
    ageDays: { min: 30, max: 365, default: 90 },
    minBytes: 32 * 1024,
    /** Placeholder left in place of a shortened tool output or permission input. */
    placeholder: '[Earlier tool output was shortened to save space. The conversation text is unchanged.]',
    /** Do not compact while a chat changed this recently. A quiet Mac, the way Time Machine waits. */
    quietMs: 10 * 60 * 1000,
    /** One day, and one hour, so callers do not spell the arithmetic. */
    msPerDay: 24 * 60 * 60 * 1000,
    recentBackupMs: 60 * 60 * 1000,
    /** How often a quiet host may compact a copy (VACUUM INTO). The live file is not replaced. */
    vacuumGapMs: 7 * 24 * 60 * 60 * 1000,
    maintenanceFile: 'idx-maintenance.db',
  },
  sqliteHeader: 'SQLite format 3\u0000',
  /** Byte offset of the big-endian user_version in a SQLite header. */
  userVersionOffset: 60,
  /** Backup file name: idx-<UTC stamp>-<reason>-v<schema>.db */
  reasons: ['pre-migration', 'daily', 'manual', 'before-restore', 'maintenance'] as readonly BackupReason[],
} as const;

const exit = (label: string, hint = '') => ({ label, hint });

/** Every word of the Recovery screen and the Settings > Data and about backup card, in one place. */
export const DB_RECOVERY = {
  kinds: {
    empty: { title: 'Your chats file is empty', reason: `${PRODUCT_NAME} found idx.db with no data in it (0 bytes). It did not start a blank copy, so nothing is overwritten.`, warn: false },
    missing: { title: 'Your chats file is missing', reason: `${PRODUCT_NAME} has started before, but idx.db is not in its data folder now. It did not start a blank copy.`, warn: false },
    'not-sqlite': { title: 'Your chats file is damaged', reason: `idx.db is not a readable database any more. ${PRODUCT_NAME} did not touch it.`, warn: false },
    corrupt: { title: 'Your chats file is damaged', reason: `idx.db failed its safety check. ${PRODUCT_NAME} did not touch it.`, warn: false },
    newer: { title: `This data is from a newer ${PRODUCT_NAME}`, reason: `It was saved by a newer version than this one. Update ${PRODUCT_NAME} to open it. This version leaves it as it is.`, warn: false },
    shrunk: { title: 'Your chats file is much smaller than last time', reason: 'It opens, but it holds far less than at the last start. Check it before going on, or restore a backup.', warn: true },
    locked: { title: 'Your chats file is in use', reason: `Another copy of ${PRODUCT_NAME} or another program has idx.db open. Close it, then try again.`, warn: false },
    unreadable: { title: 'Your chats file cannot be read', reason: `The Mac refused to read idx.db (permissions or a disk error). ${PRODUCT_NAME} did not touch it.`, warn: false },
    'backup-failed': { title: 'No safety copy could be made', reason: `${PRODUCT_NAME} makes a copy of your data before it upgrades it, and that copy failed (often a full disk). Free some space and try again.`, warn: true },
    'host-silent': { title: 'The background service did not start', reason: `${PRODUCT_NAME} started its service, but it never said it was ready, so no windows were restored. Your chats and data were not touched.`, warn: false },
    'restore-failed': { title: 'The backup could not be restored', reason: 'Your current data was not changed.', warn: true },
    'synced-folder': { title: 'Your data folder is in a synced folder', reason: `${PRODUCT_NAME} keeps your chats in a database that can be damaged when a sync service copies it while it is open, or when two Macs open it. Nothing was changed.`, warn: true },
  },
  /** Labels, in the fixed order of the screen. */
  exits: {
    restoreLatest: exit('Restore latest backup'),
    chooseBackup: exit('Choose a backup…'),
    startFresh: exit('Start fresh', 'The damaged file is moved aside and kept, never deleted.'),
    openAnyway: exit('Open it anyway'),
    retry: exit('Retry'),
    openFolder: exit('Open data folder'),
    copy: exit('Copy details'),
    quit: exit('Quit'),
  } as Readonly<Record<RecoveryAction, { label: string; hint: string }>>,
  /** `Open it anyway` reads differently for a failed backup. */
  openAnywayBackup: 'Continue without a backup',
  openAnywayRestore: 'Keep my current data',
  /** IDX-1444: words for a data folder on iCloud Drive, Dropbox or a network drive. */
  synced: {
    title: (service: string) => `Your data folder is on ${service}`,
    stepsTitle: 'Move it back to this Mac',
    /** The data folder is a link to the synced folder: put the real folder back where the link is. */
    linkedSteps: (link: string, real: string) => [`Quit ${PRODUCT_NAME}.`, `In Finder, remove the shortcut at ${link}.`, `Move the folder ${real} to that place, with the same name.`, `Open ${PRODUCT_NAME} again.`],
    /** The folder was chosen directly (IDX_DATA_DIR) or the home folder is shared. */
    plainSteps: (real: string) => [`Quit ${PRODUCT_NAME}.`, `Move ${real} to a folder on this Mac's own disk.`, 'If you set IDX_DATA_DIR, point it at the new place.', `Open ${PRODUCT_NAME} again.`],
    openAnyway: 'Open it anyway this time',
    each: 'This warning shows at every start until the folder is moved.',
  },
  screen: {
    detailsLabel: 'Details',
    foldersLine: (dir: string) => `Your data folder: ${dir}`,
    noBackups: 'There is no backup yet.',
    kept: 'Messages are never deleted. Old tool output is shortened only after a backup. The spare copy never replaces the open chats file.',
    latest: (when: string, size: string) => `Latest backup: ${when} (${size})`,
    pickerTitle: 'Choose a backup',
    pickerHint: 'The damaged file is moved aside and kept, not deleted.',
    selectedTitle: 'This copy',
    selectedBody: 'Restoring moves the damaged file aside and opens this copy. Messages in the copy stay. The spare maintenance file is never the one that opens.',
    pickerRestore: 'Restore this one',
    pickerCancel: 'Back',
    busy: 'Working…',
    keptAside: (path: string) => `The previous file is kept at ${path}.`,
    startFreshConfirm: `Start with an empty ${PRODUCT_NAME}? The damaged file stays in the data folder, and nothing is deleted.`,
    startFreshButton: 'Start fresh',
    failed: (msg: string) => `That did not work: ${msg}`,
    unusableBackup: 'Not readable',
    newerBackup: 'From a newer version of this app',
    leaveThese: 'Leave these',
    keys: 'Enter restores the latest backup when there is one.',
  },
  settings: {
    cardTitle: 'Backups',
    cardIntro: `${PRODUCT_NAME} copies your chats file before every upgrade of it and at most once a day, and keeps the newest few.`,
    /** What maintenance will never do. Shown under Backups so the quiet job is not a surprise. */
    maintenanceLabel: 'Old tool output',
    maintenanceLine: (when: string, messages: number, permissions: number, compact = true): string => `Last quiet pass ${when}: ${messages} tool result${messages === 1 ? '' : 's'} and ${permissions} approval${permissions === 1 ? '' : 's'} shortened. Messages were not touched.${compact ? '' : ' The chats file itself was not rewritten.'}`,
    dailyFailed: (when: string, why: string): string => `The daily backup failed ${when} ago: ${why}`,
    schemaOf: (n: number): string => `database version ${n}`,
    messagesLabel: 'Messages',
    chatsStay: 'Never deleted. A large old tool result may be shortened after a backup. The newest tool result in each chat stays whole.',
    shortenLabel: 'Shorten tool output after',
    shortenHint: 'Days. Only a large tool result older than this, and only after a backup. Messages stay.',
    shortenUnit: 'days',
    folderLabel: 'Backups folder',
    onThisMac: 'On this Mac',
    restoreOne: 'Restore',
    emptyCopies: 'No copies yet. Back up now, before you need one.',
    where: (dir: string) => dir,
    keepLabel: 'Backups to keep',
    keepHint: `Older copies beyond this number are removed, except the newest copy of each of the last ${DB_SAFETY.prune.schemas} database versions and up to ${DB_SAFETY.prune.preMigrationMax} upgrade copies from the last ${Math.round(DB_SAFETY.prune.preMigrationMaxAgeMs / DB_SAFETY.retention.msPerDay)} days. The newest copy is never removed.`,
    /** IDX-1443: the backups folder's total, so its disk use is never a surprise. */
    total: (copies: number, size: string): string => `${copies} cop${copies === 1 ? 'y' : 'ies'} · ${size} on disk, with the spare copy and files kept from recoveries`,
    reset: 'Reset',
    backupNow: 'Back up now',
    backingUp: 'Backing up…',
    restore: 'Restore…',
    none: 'No backup yet.',
    last: (when: string, size: string) => `Last backup ${when} · ${size}.`,
    done: 'Backup saved',
    failed: 'Backup failed',
    reason: { 'pre-migration': 'before an upgrade', daily: 'daily', manual: 'by you', 'before-restore': 'before a restore', maintenance: 'before shortening old tool output', unknown: '' } as Readonly<Record<BackupReason | 'unknown', string>>,
    restoreTitle: 'Restore a backup',
    restoreBody: (when: string) => `Restore the backup from ${when}? ${PRODUCT_NAME} restarts, and your current data is kept next to it as idx.db.replaced-…, not deleted.`,
    restoreButton: 'Restore and restart',
    restoreCancel: 'Keep current chats',
    restoreStopFirst: (n: number) => `${n} chat${n === 1 ? ' is' : 's are'} still working. Stop or finish ${n === 1 ? 'it' : 'them'} first.`,
    asideLine: (n: number) => `${n} older file${n === 1 ? '' : 's'} kept aside from earlier recoveries (idx.db.broken-… or idx.db.replaced-…).`,
    openFolder: 'Open backups folder',
  },
} as const;
