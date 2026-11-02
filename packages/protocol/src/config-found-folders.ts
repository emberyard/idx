import { PROJECT_CARDS } from './config-project-cards.js';

/**
 * IDX-725 (IDX-706 phase 2): "Found folders". A background pass that lists folders you have worked in but never added as a project:
 * the home folder (or the roots you set) to a few levels, plus every folder the CLIs remember in their own history. Read-only: nothing is
 * ever added, moved or written in a folder; the only rows written are IDX's own (`found_folders`, `found_ignores`). It runs only while the
 * Labs switch is not Off, only on request or on a slow timer (never at startup), and does a capped amount of work per tick.
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

export const FOUND_FOLDERS = {
  /** The Labs row (`LABS.features`) and the words of the switch live in config.ts; this is the stable id. */
  labId: 'projects.found-folders',
  /** `settings` table key of the person's roots / excludes / depth (JSON). Missing = the defaults below. */
  configKey: 'found:config',
  /** How deep below a root a folder may be: a root is level 0, so 4 reaches `~/a/b/c/d`. */
  depth: { default: 4, min: 1, max: 6 },
  /** `~` means the home folder. */
  defaultRoots: ['~'] as readonly string[],
  maxRoots: 12,
  maxExcludes: 200,
  maxPatternChars: 512,
  /**
   * Folder names never entered (exact name, any depth). Also never entered: every folder whose name starts with a dot (tool state), every
   * symlink (so a loop can never trap the walk), and any folder with more than `hugeDirEntries` entries. A line starting with `/` or `~`
   * in the person's list is a whole path (and everything under it).
   */
  defaultExcludes: [
    ...PROJECT_CARDS.ignoreDirs.filter((n) => n !== '.DS_Store'),
    'Applications', 'Movies', 'Music', 'Pictures', 'Caches', 'cache', 'tmp', 'temp', 'logs', 'vendor', '.npm', '.cargo', '.rustup', 'site-packages', 'Pods',
  ] as readonly string[],
  /** Never listed as found: these (and everything under them) are scratch space, not places you work. */
  scratchPrefixes: ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', '/var/tmp', '/private/var/tmp'] as readonly string[],
  /** A folder that has one of these is a project folder even with no git. */
  manifests: [
    'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'go.work', 'Package.swift', 'pom.xml', 'build.gradle', 'build.gradle.kts',
    'Gemfile', 'composer.json', 'pubspec.yaml', 'mix.exs', 'CMakeLists.txt', 'requirements.txt', 'setup.py', 'Pipfile', 'deno.json',
  ] as readonly string[],
  /** The walk: this many directories are listed, then it yields for `tickMs`. The whole pass stops at `maxDirs` / `maxFolders`. */
  walk: {
    dirsPerTick: 40,
    tickMs: 120,
    maxDirs: 25_000,
    maxFolders: 1_500,
    /** A directory with more entries than this is not entered (and counted as skipped). */
    hugeDirEntries: 2_000,
    /** `.git` file read for a linked worktree. */
    gitFileBytes: 4_096,
    gitHeadBytes: 512,
  },
  /** The cards of found folders are read like project cards but at a gentler pace, and only for a folder whose signature changed or is a day old. */
  cards: { perTick: PROJECT_CARDS.perTick, tickMs: 250, maxAgeMs: 24 * 3_600_000, maxCliFolders: 3_000 },
  /** Pause while the Mac is busy: when the 1-minute load average is above the core count, wait `backoffMs` and look again, at most `backoffMax` times per tick (then do one tick anyway). */
  load: { backoffMs: 2_000, backoffMax: 3 },
  /** A slow timer, armed only after the first ask (never at host start). */
  periodicMs: 6 * 3_600_000,
  /** A list ask starts a pass only if the last finished one is older than this. */
  staleMs: 30 * 60_000,
  /** The history stores of the CLIs, relative to the home folder; read-only, capped. */
  cliStores: {
    claude: { projects: '.claude/projects' },
    gemini: { projectsFile: '.gemini/projects.json', tmp: '.gemini/tmp' },
    grok: { sessions: '.grok/sessions' },
    cursor: { chats: '.cursor/chats' },
    antigravity: { lastFile: '.gemini/antigravity-cli/cache/last_conversations.json', conversations: '.gemini/antigravity-cli/conversations' },
  },
  /** Caps while reading those stores (per store). */
  stores: { maxDirs: 4_000, maxEntriesPerDir: 300, headBytes: 32_768, jsonBytes: 524_288, metaBytes: 8_192, pathMaxChars: 4_096, maxFolders: 3_000 },
  /** Largest list the host sends. */
  maxListed: 1_000,
  maxWorktreesListed: 40,
  /** Words on screen. */
  copy: {
    tab: 'Found folders',
    intro: 'Folders you have worked in that are not projects yet. Nothing here is added, moved or changed on disk until you click.',
    scanNow: 'Scan now',
    scanning: (dirs: number) => `Looking… ${dirs.toLocaleString()} folders checked`,
    reading: (n: number) => `Reading ${n} folder${n === 1 ? '' : 's'}…`,
    lastScan: (age: string) => `Last scan ${age} ago`,
    neverScanned: 'Not scanned yet',
    partial: 'The scan stopped at its limit; some folders may be missing. Narrow the folders below.',
    empty: 'Nothing found. Every folder this scan found is already a project, or ignored.',
    off: 'Found folders is off.',
    column: 'Folder',
    cliColumn: 'Used with',
    activityColumn: 'Last activity',
    addAsProject: 'Add as project',
    ignore: 'Ignore',
    ignoreParent: 'Ignore folders in this parent',
    reveal: 'Show in Finder',
    worktrees: (n: number) => `${n} worktree${n === 1 ? '' : 's'}`,
    worktreeOf: 'Worktree of',
    sameRepo: (where: string) => `Same repo as ${where}`,
    sameRepoProject: (name: string) => `project ${name}`,
    ignored: (n: number) => `${n} ignored`,
    restoreIgnored: 'Restore',
    limited: (n: number) => `Limited to the ${n} most recent folders`,
    added: 'Added as a project',
    addFailed: 'Could not add this folder',
    folderOnly: 'No git',
    // Where to look, on the Found folders tab of the Projects page.
    settingsRoots: 'Folders to look in (one per line, ~ is your home folder)',
    settingsExcludes: 'Never look inside (a folder name, or a whole path starting with / or ~)',
    editExcludes: (n: number) => `Edit list (${n})`,
    settingsDepth: 'How many levels down',
    settingsSave: 'Save',
    settingsReset: 'Reset to default',
    settingsSaved: 'Saved. The next scan uses these.',
    settingsInvalid: 'Folders must be a full path starting with / or ~.',
  },
  /** The renderer asks the host at most this often; while a scan runs it asks again after `pollMs`. */
  renderer: { pollMs: 1_500, idlePollMs: 20_000, clockMs: 60_000 },
} as const;

export type FoundCli = 'claude' | 'gemini' | 'grok' | 'cursor' | 'antigravity';
export const FOUND_CLIS: readonly FoundCli[] = ['claude', 'gemini', 'grok', 'cursor', 'antigravity'];
export const FOUND_CLI_NAMES: Record<FoundCli, string> = { claude: 'Claude Code', gemini: 'Gemini', grok: 'Grok', cursor: 'Cursor', antigravity: 'Antigravity' };

export interface FoundConfig { roots: string[]; excludes: string[]; depth: number }

export const defaultFoundConfig = (): FoundConfig => ({ roots: [...FOUND_FOLDERS.defaultRoots], excludes: [...FOUND_FOLDERS.defaultExcludes], depth: FOUND_FOLDERS.depth.default });
