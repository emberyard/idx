/**
 * Subsystem E constants (terminals, Claude session capture, files, profiles, Gemini).
 * Kept in its own file to avoid merge conflicts with builder A; fold into config.ts at merge.
 */
export const TERMINAL = {
  scrollbackLines: 5000,
  flushMs: 16,
  quickDeathMs: 3000,
  launchDelayMs: 500,
  defaultCols: 80,
  defaultRows: 24,
  defaultShell: '/bin/zsh',
  maxWebglContexts: 8,
  fontsGateTimeoutMs: 2000,
  maxPartialLineChars: 1_000_000,
} as const

export const CLAUDE_SESSION_POLL = {
  sessionsSubdir: '.claude/sessions',
  initialDelayMs: 3000,
  intervalMs: 2000,
  maxAttempts: 15,
  startSkewMs: 15_000,
} as const

export const FILES = {
  readMaxBytes: 2 * 1024 * 1024,
  treeMaxEntries: 5000,
  watchDebounceMs: 100,
  binarySniffBytes: 8192,
  editorAppName: 'Cursor',
  defaultIgnores: ['.git', 'node_modules', 'dist', 'out', 'build', '.next', '.turbo', 'coverage', '.cache', '.DS_Store'],
} as const

export const PROFILES = {
  supportDirSegments: ['Library', 'Application Support', 'IDX'],
  fileName: 'profiles.json',
} as const

export const GEMINI = {
  idleMs: 1500,
  tickMs: 250,
  windowChars: 2048,
  agyLastConversations: '.gemini/antigravity-cli/cache/last_conversations.json',
  agyPollIntervalMs: 1000,
  agyPollMaxAttempts: 30,
  /** Deterministic terminal id for a Gemini session's PTY, so any window can reattach to it. */
  terminalIdPrefix: 'gemini-',
} as const
