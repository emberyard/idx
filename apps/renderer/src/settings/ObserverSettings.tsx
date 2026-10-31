import { OBSERVER, observerRuleOn, resolveObserverLimit, type ObserverRuleId } from '#config';
import { Switch } from '../ui';
import { parseObserverLimits } from '../store/observerPrefs';
import { usePrefs } from '../theme/prefs';
import { PrefRow } from './BrowserSettings';
import { Row } from './parts';

const whole = (id: ObserverRuleId, v: string): boolean => /^\d+$/.test(v.trim()) && resolveObserverLimit(id, Number(v)) === Number(v);

/** ticket 514, Settings ▸ General ▸ Watch alerts: each rule has an On/Off switch and, where it has one, a threshold with its default and Reset. */
export function ObserverSettings({ only }: { /** ticket 737 (Simpler layout): just these rules (Stuck and Failing, the Needs you reasons). */ only?: readonly ObserverRuleId[] } = {}) {
  const C = OBSERVER.copy;
  const off = usePrefs((p) => p.observerOff);
  const onList = usePrefs((p) => p.observerOn);
  const limits = usePrefs((p) => p.observerLimits);
  const update = usePrefs((p) => p.update);
  return (
    <>
      {only ? null : <Row label={C.settingsTitle} description={C.settingsNote}><span /></Row>}
      {OBSERVER.ids.filter((id) => !only || only.includes(id)).map((id) => {
        const r = OBSERVER.rules[id];
        const isOn = observerRuleOn(id, off, onList);
        // ticket 617: a rule that is off by default is remembered in `observerOn`; every other rule in `observerOff`.
        const set = (want: boolean) => (r.defaultOn === false
          ? update({ observerOn: want ? [...onList.filter((x) => x !== id), id] : onList.filter((x) => x !== id) })
          : update({ observerOff: want ? off.filter((x) => x !== id) : [...off, id] }));
        return (
          <div key={id} data-observer-setting={id}>
            <Row label={`${r.word}: ${r.label}`} description={r.help}>
              <Switch aria-label={`${r.word}: ${r.label}`} checked={isOn} onChange={(e) => set(e.target.checked)} />
            </Row>
            {r.limits.max > 0 && isOn ? (
              <PrefRow label={`${r.word}: ${r.unit}`} help="" value={limits[id] === undefined ? null : String(limits[id])} placeholder={String(r.defaultValue)} invalid={C.invalid(r.limits.min, r.limits.max)} resetLabel={C.reset}
                check={(v) => whole(id, v)}
                onCommit={(v) => update({ observerLimits: parseObserverLimits({ ...limits, [id]: v === '' ? undefined : Number(v) }) })}
                onReset={() => update({ observerLimits: parseObserverLimits({ ...limits, [id]: undefined }) })} />
            ) : null}
          </div>
        );
      })}
    </>
  );
}
