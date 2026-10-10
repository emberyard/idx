/** Renderer behaviour constants (subsystem D). Visual values live in @idx/tokens. */
export const RENDERER = {
  settleAfterMs: 24 * 60 * 60 * 1000,
  toastDurationMs: 5000,
  tooltipDelayMs: 500,
  clockTickMs: 1000,
  historyLimit: 200,
  filePickerLimit: 50,
  paletteLimit: 40,
  terminalInitial: { cols: 80, rows: 24 },
  terminalOnlyCommands: ['login', 'logout', 'plugin', 'hooks', 'memory', 'voice', 'vim', 'theme', 'config', 'doctor'],
  fileUrlScheme: 'idx-file',
  storage: { theme: 'idx.theme', prefs: 'idx.prefs' },
} as const;
