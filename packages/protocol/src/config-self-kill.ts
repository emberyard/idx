/**
 * IDX-1719: a kill-by-name (`pkill`, `killall`, `kill $(pgrep …)`, `pgrep … | xargs kill`) whose pattern would match one of IDX's own
 * processes is held in EVERY mode that IDX can gate, Bypass and Autonomous included. This table holds the words and the markers; the
 * rules are in `self-kill.ts` (pure) and the live process list is read by the host (`apps/host/src/approvals/self-kill-guard.ts`).
 */
export type OwnKind = 'window' | 'app' | 'helper' | 'host' | 'mcp';

export const SELF_KILL = {
  /** The rule id on the log row and the held card's key. */
  ruleId: 'self.kill',
  /** Short name of the held kind (the card's chip). */
  label: 'Would stop IDX',
  /**
   * How IDX's own processes are recognised by their command line (JavaScript regex sources, first match wins). Besides these the host
   * counts its own pid, its parent (the Electron app) and the parent's direct children (the helpers and renderers).
   */
  markers: [
    { kind: 'window', re: '--idx-window-id=' },
    { kind: 'mcp', re: '(^|[\\s/])idx-mcp([\\s.]|$)' },
    { kind: 'helper', re: '/IDX[^/]*\\.app/Contents/Frameworks/' },
    { kind: 'app', re: '/IDX[^/]*\\.app/Contents/MacOS/' },
  ] as readonly { kind: OwnKind; re: string }[],
  /** IDX-1729: the held-list notice keys (category system) for a kill by name; one is folded into the self-kill notice when both fire for one command. */
  foldKeys: ['system:pkill', 'system:killall', 'system:kill by name'] as readonly string[],
  /** A kill-by-name needs a look only when the command says one of these words. */
  triggerWords: ['kill', 'pgrep', 'pidof'] as readonly string[],
  /** Signal names (without SIG) so `pkill -TERM x` reads as a signal and `pkill -fl x` as flags. */
  signals: ['HUP', 'INT', 'QUIT', 'ILL', 'TRAP', 'ABRT', 'EMT', 'FPE', 'KILL', 'BUS', 'SEGV', 'SYS', 'PIPE', 'ALRM', 'TERM', 'URG', 'STOP', 'TSTP', 'CONT', 'CHLD', 'TTIN', 'TTOU', 'IO', 'XCPU', 'XFSZ', 'VTALRM', 'PROF', 'WINCH', 'INFO', 'USR1', 'USR2'] as readonly string[],
  /** How long and how big the process list read may be. A list that cannot be read in time means "hold". */
  list: { timeoutMs: 3000, maxBytes: 16 * 1024 * 1024 },
  copy: {
    window: 'This would close an IDX window.',
    app: 'This would quit IDX.',
    helper: 'This would stop part of IDX (one of its helper processes).',
    host: 'This would stop IDX’s background service, and every chat running in it.',
    mcp: 'This would stop the link IDX gives its chats (idx-mcp).',
    unreadable: 'IDX could not tell which processes this would stop, so it asks first.',
    /** `what` is one of the lines above, `pattern` the part of the command that matched (left out when unknown). */
    held: (what: string, pattern?: string): string => (pattern === undefined || pattern === '' ? what : `${what} It matches “${pattern}”.`),
  },
} as const;
