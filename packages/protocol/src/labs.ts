import type { LabRow, LabsSnapshot } from './schemas/labs.js';

/**
 * IDX-708: the one question every Labs feature asks: "may I act here, now?". Pure, shared by the host (`LabsService.allows`)
 * and the renderer (`useLab(id).allows`). Unknown feature or no answer yet = Off: the safe answer.
 *  - off: never.
 *  - on: always.
 *  - limited by projects: only for a chosen project (no project in the question = no).
 *  - limited by a cap: while `count` (how many the feature already runs) is below the cap.
 */
export function labAllows(row: LabRow | undefined, ctx: { projectId?: string | null; count?: number } = {}): boolean {
  if (!row || row.retired) return false;
  if (row.state === 'on') return true;
  if (row.state === 'off') return false;
  if (row.limited.kind === 'projects') return typeof ctx.projectId === 'string' && row.projects.includes(ctx.projectId);
  return (ctx.count ?? 0) < labCap(row);
}

/** The cap a Limited feature runs under: the person's number inside the feature's range, else its default. */
export function labCap(row: LabRow): number {
  if (row.limited.kind !== 'cap') return 0;
  const { min, max } = row.limited;
  return row.cap === null ? row.limited.default : Math.min(max, Math.max(min, row.cap));
}

export const labRow = (snap: LabsSnapshot | null | undefined, id: string): LabRow | undefined => snap?.features.find((f) => f.id === id);
