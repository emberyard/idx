import { TUNING, resolveTuning } from '#config';
import { usePrefs } from '../theme/prefs';
import { PrefRow } from './BrowserSettings';

/** ticket 517: Settings ▸ General ▸ Fine tuning. Each behaviour that used to be a fixed number: its default as the placeholder, a value check, Reset. */
export function TuningSettings() {
  const tuning = usePrefs((p) => p.tuning);
  const update = usePrefs((p) => p.update);
  return (
    <>
      {TUNING.rows.map((r) => (
        <PrefRow key={r.id} label={`${r.label} (${r.unit})`} help={r.help} value={tuning[r.id] === undefined ? null : String(tuning[r.id])} placeholder={String(r.default)} invalid={TUNING.copy.invalid(r)}
          resetLabel={TUNING.copy.reset}
          check={(v) => /^\d+$/.test(v.trim()) && resolveTuning(r.id, Number(v)) === Number(v)}
          onCommit={(v) => { const next = { ...tuning }; if (v === '' || Number(v) === r.default) delete next[r.id]; else next[r.id] = Number(v); update({ tuning: next }); }}
          onReset={() => { const next = { ...tuning }; delete next[r.id]; update({ tuning: next }); }} />
      ))}
    </>
  );
}
