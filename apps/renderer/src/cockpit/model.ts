import { COCKPIT_TIME } from '@idx/protocol/config-cockpit';
import type { Session, SessionStatus } from '@idx/protocol/schemas';
import { CLI_MARK, DEV_MARKER } from '#config';
import { COCKPIT } from '@idx/protocol/config-cockpit';

function cliName(raw: string): string {
  return (CLI_MARK.names as Record<string, string>)[raw] ?? raw;
}

export type Lane = 'needs' | 'working' | 'quiet';

export type BoardRow = {
  id: string;
  projectId: string;
  title: string;
  project: string;
  lane: Lane;
  cli: string;
  model: string;
  preview: string;
  branch: string;
  files: number;
  add: number;
  del: number;
  updatedAt: number;
  age: string;
  /** Why it needs you, when the host said so. */
  reason: string;
  /** The chat ended in an error, so the waiting lane is not an ask. */
  error: boolean;
};

export type Scope = 'needs' | 'working' | 'quiet' | 'all';

/** Waiting first. A quiet board falls through to what is still running. */
export function defaultScope(rows: BoardRow[]): Scope {
  if (rows.some((r) => r.lane === 'needs')) return 'needs';
  if (rows.some((r) => r.lane === 'working')) return 'working';
  return 'all';
}

export function visibleRows(rows: BoardRow[], scope: Scope): BoardRow[] {
  return scope === 'all' ? rows : rows.filter((r) => r.lane === scope);
}

const LANE: Record<SessionStatus, Lane> = {
  needs_you: 'needs',
  working: 'working',
  error: 'needs',
  idle: 'quiet',
  done: 'quiet',
};

export function laneOf(status: SessionStatus, waiting: boolean): Lane {
  if (waiting || status === 'needs_you' || status === 'error') return 'needs';
  return LANE[status];
}

export function ageLabel(at: number, now: number): string {
  const sec = DEV_MARKER.secondMs;
  const min = DEV_MARKER.minuteMs / sec;
  const hour = DEV_MARKER.hourMs / DEV_MARKER.minuteMs;
  const s = Math.max(0, Math.round((now - at) / sec));
  if (s < min) return 'just now';
  const m = Math.round(s / min);
  if (m < hour) return `${m}m`;
  const h = Math.round(m / hour);
  if (h < DEV_MARKER.boardDayAfterHours) return `${h}h`;
  return `${Math.round(h / (DEV_MARKER.dayMs / DEV_MARKER.hourMs))}d`;
}

export function boardRows(input: {
  sessions: Session[];
  projectName: (id: string) => string;
  waiting: Set<string>;
  now: number;
  reasons?: Record<string, string>;
}): BoardRow[] {
  return input.sessions
    .filter((s) => !s.archived)
    .map((s) => {
      const did = s.labels?.did;
      return {
        id: s.id,
        projectId: s.projectId,
        title: s.title || 'Untitled chat',
        project: input.projectName(s.projectId) || 'No project',
        lane: laneOf(s.status, input.waiting.has(s.id)),
        cli: cliName(s.labels?.cli || s.kind),
        model: s.labels?.model || s.model || '',
        preview: s.preview || s.titleFull || '',
        branch: s.labels?.branch || '',
        files: did?.files ?? 0,
        add: did?.add ?? 0,
        del: did?.del ?? 0,
        updatedAt: s.lastActivityAt ?? s.updatedAt,
        age: ageLabel(s.lastActivityAt ?? s.updatedAt, input.now),
        reason: (input.reasons?.[s.id] ?? '').slice(0, COCKPIT.reasonChars),
        error: s.status === 'error',
      };
    })
    .sort((a, b) => {
      const order: Record<Lane, number> = { needs: 0, working: 1, quiet: 2 };
      return order[a.lane] - order[b.lane] || b.updatedAt - a.updatedAt;
    });
}

/** A short brief another CLI can read. No paths from the machine, no secrets. */
/** One paragraph another CLI can read. No paths, no secrets, no field labels. */
export function handoffText(row: BoardRow): string {
  const who = [row.cli, row.model].filter(Boolean).join(' ');
  const where = row.branch ? `${row.project} on ${row.branch}` : row.project;
  const files = row.files ? ` It touched ${row.files} ${row.files === 1 ? 'file' : 'files'} (+${row.add} −${row.del}).` : '';
  const note = row.preview && row.preview !== row.title ? row.preview.trim().replace(/[.]+$/, '') : '';
  const ask = note ? ` ${note}.` : '';
  return `Continue "${row.title}" in ${where} with ${who}.${files}${ask}`;
}

/** A line that only repeats the lane is not worth a second sentence. */
export function isGenericStatus(row: BoardRow, line: string): boolean {
  return line === `Waiting on you in ${row.project}.` || line === `${row.cli} is still on this.` || line.startsWith('Last movement');
}

function said(row: BoardRow): string {
  const line = row.preview.trim();
  return line && line !== row.title ? line : '';
}

export function summaryText(row: BoardRow): string {
  if (row.error) return said(row) || `Waiting on you in ${row.project}.`;
  if (row.lane === 'needs') return row.reason && row.reason !== row.title ? row.reason : said(row) || `Waiting on you in ${row.project}.`;
  if (row.lane === 'working') return said(row) || `${row.cli} is still on this.`;
  return said(row) || changedLine(row) || `Last movement ${row.age}.`;
}

/** File movement, when there is any. Empty when the chat has not touched files. */
export function changedLine(row: BoardRow): string {
  if (!row.files) return '';
  return `${row.files} ${row.files === 1 ? 'file' : 'files'} changed (+${row.add} −${row.del}).`;
}
