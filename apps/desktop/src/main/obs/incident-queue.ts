import { appendFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { INCIDENTS, incidentCode, type IncidentKind } from '@idx/protocol/config-incidents';

/**
 * IDX-1846: the main process has no database, and the host may be busy or down exactly when something goes wrong, so incidents are appended
 * as one line each to `<data folder>/incidents-pending.jsonl` and the host reads and removes the file (its own switch decides whether they
 * are kept). A line is `{ kind, code, ts, v }`: a short checked code, never text. Never throws; a full file drops the line.
 */
export function queueIncident(root: string, kind: IncidentKind, code: string, ts: number, version: string): void {
  try {
    const file = join(root, INCIDENTS.pendingFile);
    if (existsSync(file) && statSync(file).size > INCIDENTS.pendingMaxBytes) return;
    appendFileSync(file, `${JSON.stringify({ kind, code: incidentCode(code), ts, v: version.slice(0, 32) })}\n`, { mode: 0o600 });
  } catch { /* recording never breaks the app */ }
}
