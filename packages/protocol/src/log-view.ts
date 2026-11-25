import { OBSERVABILITY } from './config.js';

/** IDX-1419: one log line as the in-app log view shows it. Fields the line did not carry are absent, never guessed. */
export interface LogViewLine {
  time?: string;
  level?: string;
  component?: string;
  message: string;
  /** Every other field of a JSON line, as `key=value` (errors included). */
  extra?: string;
}

const V = OBSERVABILITY.viewer;

/** The label of a log file: a known name ("App"), a rotated copy ("App (older, 1)"), else the file name. */
export function logLabel(name: string): string {
  const m = /^(.*?)\.(\d+)$/.exec(name);
  const base = m ? m[1]! : name;
  const known = V.copy.names[base];
  if (!known) return name;
  return m ? V.copy.older(known, m[2]!) : known;
}

/** True when the window may ask main for this log (a plain name, no folder part). */
export function isLogName(name: string): boolean {
  return V.namePattern.test(name) && !name.includes('..');
}

const short = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));

/** Local `HH:MM:SS` (with the date when it is not today) of an ISO time; the raw text when it does not parse. */
export function logTime(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = new Date(t);
  const pad = (n: number): string => String(n).padStart(2, '0');
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const today = new Date(now);
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay ? clock : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${clock}`;
}

/** Turns a log's text (JSON lines or plain lines) into readable rows, the newest `max` kept, oldest first. */
export function parseLogText(text: string, max: number = V.maxLines, now: number = Date.now()): LogViewLine[] {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const kept = lines.length > max ? lines.slice(lines.length - max) : lines;
  return kept.map((line) => {
    if (!line.startsWith('{')) return { message: line };
    try {
      const v = JSON.parse(line) as Record<string, unknown>;
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { message: line };
      const { ts, level, component, msg, ...rest } = v;
      const out: LogViewLine = { message: typeof msg === 'string' ? msg : short(msg ?? '') };
      if (typeof ts === 'string') out.time = logTime(ts, now);
      if (typeof level === 'string') out.level = level;
      if (typeof component === 'string') out.component = component;
      const extra = Object.entries(rest).map(([k, x]) => `${k}=${short(x)}`).join(' ');
      if (extra) out.extra = extra;
      return out;
    } catch { return { message: line }; }
  });
}

/** The rows as plain text (Copy). */
export function logRowsText(rows: readonly LogViewLine[]): string {
  return rows.map((r) => [r.time, r.level, r.component, r.message, r.extra].filter(Boolean).join('  ')).join('\n');
}
