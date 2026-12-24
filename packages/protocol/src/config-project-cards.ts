import { PRODUCT_NAME } from './config.js';

/**
 * IDX-706 phase 1: the "what is this" card of a project. Rules only: no model, no network, nothing written outside IDX's own database.
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 * Every number is a default. The state thresholds are the only ones a person would want to move; they are constants here, not yet settings.
 */

/** Active = something happened in the last `quietAfterDays`; Quiet = up to `dormantAfterDays`; Dormant = longer ago (or never). */
export type ProjectCardState = 'active' | 'quiet' | 'dormant';

const DAY = 86_400_000;

export const PROJECT_CARDS = {
  /** Staleness thresholds in days since the newest of: an IDX chat, a git commit, a sampled file change. */
  quietAfterDays: 14,
  dormantAfterDays: 90,
  /** A cached card is read again at most this often (lazy: only when the Projects page, the sidebar or a focus asks). */
  refreshMinMs: 5 * 60_000,
  /** A forced refresh (the window came back to the front) still waits this long after the last read of that project. */
  forceMinMs: 30_000,
  /** Work per tick: this many projects are read, then the loop yields for `tickMs` so the host stays responsive. */
  perTick: 3,
  tickMs: 150,
  /** At most this many `git` processes at once (the rest wait). */
  gitConcurrency: 2,
  /** The one line that says what a project is (README heading + first sentence, or a manifest description). */
  descriptionMaxChars: 140,
  /** Only this much of a README is read. */
  readmeBytes: 8 * 1024,
  /** A manifest bigger than this is ignored (never read into memory). */
  manifestMaxBytes: 256 * 1024,
  git: {
    /** One git call that takes longer is dropped and the fact reads "unknown", never a guess. */
    timeoutMs: 4_000,
    /** `status` output beyond this many lines is counted, not kept. */
    maxStatusLines: 2_000,
    maxBufferBytes: 8 * 1024 * 1024,
  },
  /** A remote that is not a url (a local path) is shown as it is, cut at this many characters. */
  remoteMaxChars: 80,
  /** How much of a README / notes file is looked at, in lines; a heading is not repeated when the sentence starts with its first `headingEchoChars` characters. */
  readmeMaxLines: 80,
  notesMaxLines: 40,
  headingEchoChars: 30,
  /** Cheap file-activity sampling: top level + a few folders one level down, each listing and the whole run capped. */
  sample: {
    maxEntriesPerDir: 400,
    maxStats: 300,
    maxSubdirs: 12,
    maxMs: 400,
    /** A folder with more entries than this is "huge": its listing is cut at `maxEntriesPerDir` and the card says it was sampled. */
    hugeDirEntries: 5_000,
  },
  /** Folders never entered while sampling or looking for manifests. */
  ignoreDirs: [
    '.git', 'node_modules', '.pnpm-store', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', 'target',
    'Pods', 'DerivedData', '.gradle', '.idea', '.DS_Store', 'Library', '.Trash', 'coverage', '.parcel-cache', '.svelte-kit', '.expo',
  ],
  readmeNames: ['README.md', 'README.markdown', 'README.mdx', 'README', 'README.txt', 'README.rst', 'readme.md', 'Readme.md'],
  /** Subfolders of a monorepo whose manifests add to the stack. */
  monorepoDirs: ['apps', 'packages', 'services', 'libs'],
  monorepoMaxChildren: 12,
  /** Words on screen. */
  copy: {
    column: 'What it is',
    stateColumn: 'State',
    noDescription: 'No description',
    states: { active: 'Active', quiet: 'Quiet', dormant: 'Dormant' } as const satisfies Record<ProjectCardState, string>,
    unsaved: 'Unsaved work',
    unsavedWhy: { dirty: (n: number) => `${n} changed file${n === 1 ? '' : 's'} not committed`, unpushed: (n: number) => `${n} commit${n === 1 ? '' : 's'} not pushed`, noRemote: 'no remote: this folder is the only copy' },
    suggestArchive: 'Suggest archive',
    suggestArchiveHint: `Dormant for a long time, nothing unsaved. Archiving only hides it in ${PRODUCT_NAME}; the folder is never touched. Restore it at the foot of Projects.`,
    folderMissing: 'Folder not found',
    noGit: 'No git',
    noRemote: 'No remote',
    sampled: 'Large folder: activity sampled',
    reading: 'Reading…',
    monorepo: 'Monorepo',
    since: (age: string) => `last activity ${age} ago`,
    /** IDX-1502: under a minute ago ("last activity now ago" read wrong). */
    sinceJustNow: 'last activity just now',
    never: 'no activity found',
  },
  /** The renderer asks the host at most this often (a forced ask, on window focus, waits `focusMinMs`); while the host is still reading it asks again after `pollMs`, up to `pollMax` times. */
  renderer: { minMs: 20_000, focusMinMs: 60_000, pollMs: 1_500, pollMax: 20 },
} as const;

/** State from the age of the newest activity; null (nothing found) is Dormant. */
export function cardState(lastActivityAt: number | null, now: number): ProjectCardState {
  if (lastActivityAt === null) return 'dormant';
  const age = now - lastActivityAt;
  if (age < PROJECT_CARDS.quietAfterDays * DAY) return 'active';
  if (age < PROJECT_CARDS.dormantAfterDays * DAY) return 'quiet';
  return 'dormant';
}
