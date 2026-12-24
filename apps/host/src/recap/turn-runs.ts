import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { ShellRun } from '@idx/protocol/check-runs';
import { SNAPSHOTS } from '@idx/protocol/config';

/*
 * ticket 1918: a chat's shell calls as they stand now: what each one's result said, whether it was sent to the background, and whether a file
 * changed after it (a later edit call, or a changed file written after the result came in). Stored rows and file times only. One reader, so the
 * answer's checks and the pull request text agree.
 */
export interface RunRow { parts: ReadonlyArray<{ type: string; [k: string]: unknown }>; ts: number }

/** A write this soon after a result is the command's own last words, not a later edit (ms). */
const WRITE_SLACK_MS = 50;

export function shellRunsOf(rows: readonly RunRow[], changed: readonly string[] = []): ShellRun[] {
  const calls: Array<{ id: string; command: string; background: boolean; at: number }> = [];
  const edits = new Set<string>();
  const results = new Map<string, { failed: boolean; output: string; ts: number; at: number }>();
  let lastEdit = -1;
  let at = 0;
  for (const row of rows) {
    for (const p of row.parts) {
      at += 1;
      if (p.type === 'tool_use' && typeof p.id === 'string') {
        const input = p.input as { command?: unknown; run_in_background?: unknown } | null | undefined;
        if (SNAPSHOTS.editTools.includes(String(p.name))) edits.add(p.id);
        else if (input && typeof input === 'object' && typeof input.command === 'string' && input.command.trim() !== '') calls.push({ id: p.id, command: input.command, background: input.run_in_background === true, at });
      } else if (p.type === 'tool_result' && typeof p.id === 'string' && p.streaming !== true) {
        results.set(p.id, { failed: p.isError === true, output: typeof p.output === 'string' ? p.output : '', ts: row.ts, at });
        if (edits.has(p.id) && p.isError !== true) lastEdit = at;
      }
    }
  }
  const written = changed.reduce((latest, path) => {
    if (!isAbsolute(path)) return latest;
    try { return Math.max(latest, statSync(path).mtimeMs); } catch { return latest; }
  }, 0);
  return calls.map((c) => {
    const r = results.get(c.id);
    return { command: c.command, background: c.background, result: r ? { failed: r.failed, output: r.output } : null, stale: r !== undefined && (lastEdit > r.at || written > r.ts + WRITE_SLACK_MS) };
  });
}
