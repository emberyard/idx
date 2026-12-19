/**
 * IDX-1846 incident record: one local, read-only list of what went wrong in the app (a start that failed, a terminal that never
 * reported, a host that stopped answering, a window error, a send that failed). Rows hold a kind, times, the app version, the chat
 * and project ids when known and ONE short code. Never message text, a prompt, a path or tool output: the code is checked against a
 * strict pattern and anything else is stored as `unknown`. Repeats are counted on one row (like the log de-duplicator).
 * Same switch as the other ledgers (`usageTracking`, on by default). Every number lives here.
 */
export const INCIDENTS = {
  /** Every kind a row can have. */
  kinds: [
    'start-failure', 'terminal-start-timeout', 'host-missed-ping', 'host-restart',
    'renderer-error', 'send-failed', 'host-error',
  ] as const,
  /** A code is letters, digits and `._:-` only, at most this long. Anything else is stored as `unknown`. */
  codePattern: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,47}$/,
  codeMaxChars: 48,
  unknownCode: 'unknown',
  /** The same kind + code + chat inside this window is one row with a count. */
  dedupeWindowMs: 10 * 60_000,
  /** Oldest rows past this many are dropped on write. */
  maxRows: 2000,
  /** Rows kept in the file the desktop appends to while the host is busy or down; read and removed by the host. */
  pendingFile: 'incidents-pending.jsonl',
  pendingMaxBytes: 256 * 1024,
  /** How often the host reads the pending file. */
  drainMs: 30_000,
  list: { defaultRows: 50, maxRows: 200 },
  /** The tool's help (the person reads the tool list). */
  copy: {
    toolHelp: 'What went wrong in the app, newest first: a start that failed, a terminal that never reported, a host that stopped answering, a window error, a send that failed. Each row has a kind, a short code, how many times it repeated, when, the app version and the chat and project when known. No message text. Use it to file a ticket.',
    off: 'Incident recording is off (Settings > Diagnostics, usage tracking).',
  },
} as const;

export type IncidentKind = (typeof INCIDENTS.kinds)[number];

/** A code that is safe to store: matches the pattern, else `unknown`. Free text never gets through. */
export function incidentCode(code: unknown): string {
  return typeof code === 'string' && INCIDENTS.codePattern.test(code) ? code : INCIDENTS.unknownCode;
}

/** The error class of a message such as `TypeError: x is not a function` (only the class name, never the rest). */
export function errorClassOf(message: string): string {
  const m = /^([A-Z][A-Za-z0-9]{0,40}(?:Error|Exception|Rejection))\b/.exec(message);
  return m ? m[1]! : 'Error';
}
