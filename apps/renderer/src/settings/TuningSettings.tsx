import { TUNING } from '#config';
import { NumberRow } from './row';

/** Stored: a number only while it differs from the default (the parsers drop an equal one), so the box is empty at the default and its placeholder says it. */
const TUNED = { read: (raw: unknown): number | null => (typeof raw === 'number' ? raw : null), write: (v: number | null): number | null => v, default: null as number | null };

/** ticket 517: Settings ▸ General ▸ Advanced ▸ Fine tuning: each behaviour that used to be a fixed number. */
export function TuningRows() {
  return (
    <>
      {TUNING.rows.map((r) => <NumberRow key={r.id} k={`tuning.${r.id}`} enc={TUNED} unit={r.unit} min={r.min} max={r.max} placeholder={String(r.default)} more={r.help} />)}
    </>
  );
}
