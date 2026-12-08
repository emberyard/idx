import { OBSERVER, observerRuleOn, type ObserverRuleId } from '#config';
import { usePrefs } from '../theme/prefs';
import { ownModel } from './pages/models';
import { SwitchRow } from './row';

/**
 * One Watch rule as a switch. ticket 617: a rule that is off by default is remembered in `observerOn`, every other rule in `observerOff`.
 * The keys are `observer.stuck` and `observer.failing` (rule ids `stuck` and `loop`); Over and Waiting have no control and their stored values are honoured.
 */
function WatchRule({ id, k }: { id: ObserverRuleId; k: string }) {
  const r = OBSERVER.rules[id];
  const off = usePrefs((p) => p.observerOff);
  const onList = usePrefs((p) => p.observerOn);
  const update = usePrefs((p) => p.update);
  const isOn = observerRuleOn(id, off, onList);
  const set = (want: boolean) => {
    const s = usePrefs.getState();
    if (r.defaultOn === false) update({ observerOn: want ? [...s.observerOn.filter((x) => x !== id), id] : s.observerOn.filter((x) => x !== id) });
    else update({ observerOff: want ? s.observerOff.filter((x) => x !== id) : [...s.observerOff, id] });
  };
  const shown = 'settingsLabel' in r && typeof r.settingsLabel === 'string' ? r.settingsLabel : `${r.word}: ${r.label}`;
  const model = ownModel<boolean>({ value: isOn, default: r.defaultOn !== false, set, label: shown });
  return <SwitchRow k={k} label={shown} model={model} more={r.help} />;
}

/** ticket 514, ticket 1680: Settings ▸ Notifications: the Stuck rule is one of the seven rows, the Failing rule is in Advanced. */
export const WatchStuckRow = () => <WatchRule id="stuck" k="observer.stuck" />;
export const WatchFailingRow = () => <WatchRule id="loop" k="observer.failing" />;
