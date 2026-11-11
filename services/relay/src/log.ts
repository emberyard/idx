/**
 * Logs the relay is allowed to emit. Fields are an allow-list.
 * Message bodies, bearer tokens, token hashes, signatures and public keys are not fields.
 */

export const LOG_FIELDS = ['event', 'status', 'reason', 'role', 'op', 'sockets'] as const;
export type LogField = (typeof LOG_FIELDS)[number];

export type LogLine = { event: string; status?: number; reason?: string; role?: string; op?: string; sockets?: number };

export function formatLog(line: LogLine): string {
  const out: Record<string, string | number> = { event: line.event };
  if (line.status !== undefined) out.status = line.status;
  if (line.reason !== undefined) out.reason = line.reason;
  if (line.role !== undefined) out.role = line.role;
  if (line.op !== undefined) out.op = line.op;
  if (line.sockets !== undefined) out.sockets = line.sockets;
  return JSON.stringify(out);
}
