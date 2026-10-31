import { DB_SAFETY } from '@idx/protocol/config-db-safety';

/**
 * IDX-550: one tolerant way to read a stored JSON column. A row that cannot be read is skipped (or its column takes a default),
 * the table and id are logged, and the raw value is left untouched in the database. Reading never throws, so one bad row can
 * never stop the host from starting or fail a whole list.
 */
export type RowProblem = { table: string; id: string; column: string; reason: string };

let report: (p: RowProblem) => void = () => undefined;
/** The host wires this to its log and error records once at start. */
export function onRowProblem(fn: (p: RowProblem) => void): void { report = fn; }
/** Every problem seen this run (newest last, capped), for the quiet notice and tests. */
const seen: RowProblem[] = [];
export const rowProblems = (): readonly RowProblem[] => seen;
export function clearRowProblems(): void { seen.length = 0; }

function note(p: RowProblem): void {
  if (seen.length < DB_SAFETY.rowProblems.keep) seen.push(p);
  try { report(p); } catch { /* reporting never breaks a read */ }
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, DB_SAFETY.rowProblems.reasonChars);

/** JSON.parse that gives `fallback` (and records the problem) instead of throwing. */
export function parseColumn<T>(raw: string | null | undefined, fallback: T, where: { table: string; id: string; column: string }): T {
  if (raw === null || raw === undefined) return fallback;
  try { return JSON.parse(raw) as T; } catch (e) { note({ ...where, reason: reasonOf(e) }); return fallback; }
}

/** Decodes every row; a row whose decoder throws is skipped and recorded. */
export function decodeRows<R extends { id: string }, T>(table: string, rows: readonly R[], decode: (r: R) => T): T[] {
  const out: T[] = [];
  for (const r of rows) {
    try { out.push(decode(r)); } catch (e) { note({ table, id: String(r.id), column: '*', reason: reasonOf(e) }); }
  }
  return out;
}

/** Throws if `v` is not what the column promises; used inside decoders so a wrong-shaped value counts as a bad row. */
export function expect(ok: boolean, what: string): void { if (!ok) throw new Error(`${what} is not the expected shape`); }
