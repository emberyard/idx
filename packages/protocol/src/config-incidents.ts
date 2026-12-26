import { classifyStartFailure, type StartFailureKind } from './config-start-failure.js';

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
    // ticket 1906: a chat's turn that ended in an error (the chat then stands still until someone acts), by its kind.
    'turn-stopped',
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
    toolHelp: 'What went wrong in the app, newest first: failed starts, terminal timeouts, host restarts, window errors, failed sends. Kind, short code, repeat count, time, version, chat and project. No message text. Use it to file tickets.',
    off: 'Incident recording is off (Settings > Data and about > Recorded activity).',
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

/**
 * IDX-1853: the class of a failure as ONE short word, for the `code` of a send-failed or start-failure row. Only classes the app already
 * knows: a driver's own `code` first, then the start-failure kind, then a few well-known phrases. Never message text; `unknown` only when
 * nothing matches.
 */
export const FAILURE_CLASSES = ['limit', 'auth', 'network', 'cli-exited', 'model', 'trust', 'cli-missing', 'timeout', 'refused', 'context', 'config', 'unsupported', 'protocol', 'resume-failed', 'no-copy', 'mode'] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

/** A driver's own failure code (and Claude's reply error codes) to a class. */
const CODE_CLASS: Readonly<Record<string, FailureClass>> = {
  quota: 'limit', rate_limit: 'limit', plan_blocked: 'limit', billing_error: 'refused', max_output_tokens: 'context',
  not_signed_in: 'auth', authentication_failed: 'auth', network: 'network', server_error: 'network', exited: 'cli-exited',
  context_window: 'context', unsafe_config: 'config', unsupported: 'unsupported', protocol: 'protocol', mode_refused: 'mode',
  model_not_found: 'model', invalid_model: 'model',
};
const KIND_CLASS: Readonly<Partial<Record<StartFailureKind, FailureClass>>> = {
  'no-copy': 'no-copy', hung: 'timeout', garbage: 'protocol', 'silent-exit': 'cli-exited', 'no-model': 'model', 'cli-missing': 'cli-missing',
  'not-signed-in': 'auth', trust: 'trust', 'resume-failed': 'resume-failed', network: 'network', exited: 'cli-exited',
};
const MESSAGE_CLASS: readonly { cls: FailureClass; re: RegExp }[] = [
  { cls: 'limit', re: /usage limit|rate.?limit|limit (has been )?reached|hit your limit|out of (extra )?usage|quota|too many requests|\b429\b/i },
  { cls: 'refused', re: /can(?:'|\u2019)?t use your (?:claude )?(?:subscription|plan)|payment is past due|subscription is past due|credit balance/i },
  { cls: 'model', re: /\bmodel\b.*\b(not found|not available|unavailable|not supported|does not exist|no access|not allowed)\b|\b(invalid|unknown|unsupported) model\b|model_not_found|issue with the selected model/i },
  { cls: 'timeout', re: /timed? ?out|timeout|did not answer/i },
  { cls: 'context', re: /context (window|length)|prompt is too long|too many tokens|maximum context/i },
  { cls: 'cli-exited', re: /process exited|exited with|exit code|terminated|crashed|killed|closed (right away|unexpectedly)/i },
];

/** The class of a failure from what it carries (its driver code, the start kind, its message). Free text is read, never kept. */
export function failureClassOf(f: { message?: string | undefined; code?: string | undefined; kind?: StartFailureKind | undefined }): FailureClass | 'unknown' {
  if (f.code && CODE_CLASS[f.code]) return CODE_CLASS[f.code]!;
  const message = f.message ?? '';
  const k = KIND_CLASS[f.kind && f.kind !== 'unknown' ? f.kind : classifyStartFailure(message)];
  // A specific phrase (a limit, a refused plan, a model) wins over the generic "exited" kinds.
  const phrase = MESSAGE_CLASS.find((m) => m.re.test(message));
  if (phrase && (!k || k === 'cli-exited' || k === 'resume-failed')) return phrase.cls;
  return k ?? phrase?.cls ?? 'unknown';
}
