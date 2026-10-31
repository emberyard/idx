import { RECAP, SUGGEST, resolveRecapMinutes } from '#config';
import { usePrefs } from '../theme/prefs';
import { Switch } from '../ui';
import { PrefRow } from './BrowserSettings';
import { Row } from './parts';

/** ticket 705, Settings ▸ General: the chat recap (on by default, its idle minutes with Reset) and New chat suggestions (on by default). */
export function RecapSettings() {
  const on = usePrefs((p) => p.recapOn);
  const minutes = usePrefs((p) => p.recapMinutes);
  const suggest = usePrefs((p) => p.newChatSuggest);
  const update = usePrefs((p) => p.update);
  const { min, max } = RECAP.limits;
  return (
    <>
      <Row label={RECAP.copy.settingLabel} description={RECAP.copy.settingHelp}>
        <Switch aria-label={RECAP.copy.settingLabel} data-setting="recap" checked={on} onChange={(e) => update({ recapOn: e.target.checked })} />
      </Row>
      {on ? (
        <PrefRow label={RECAP.copy.minutesLabel} help={RECAP.copy.minutesHelp} value={minutes === null ? null : String(minutes)} placeholder={String(RECAP.idleMinutes)}
          invalid={RECAP.copy.invalid(min, max)} resetLabel={RECAP.copy.reset}
          check={(v) => /^\d+$/.test(v.trim()) && resolveRecapMinutes(Number(v)) === Number(v)}
          onCommit={(v) => update({ recapMinutes: v === '' || Number(v) === RECAP.idleMinutes ? null : Number(v) })} onReset={() => update({ recapMinutes: null })} />
      ) : null}
      <Row label={SUGGEST.copy.settingLabel} description={SUGGEST.copy.settingHelp}>
        <Switch aria-label={SUGGEST.copy.settingLabel} data-setting="new-chat-suggest" checked={suggest} onChange={(e) => update({ newChatSuggest: e.target.checked })} />
      </Row>
    </>
  );
}
