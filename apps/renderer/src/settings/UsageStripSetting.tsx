import { USAGE_STRIP } from '#config';
import { usePrefs } from '../theme/prefs';
import { Button, Segmented } from '../ui';
import { Row } from './parts';

/** ticket 626, Settings ▸ General ▸ Usage strip: where the always-visible usage strip lives (sidebar footer, top bar, off), with Reset. */
export function UsageStripSetting() {
  const C = USAGE_STRIP.copy;
  const value = usePrefs((p) => p.usageStrip);
  const update = usePrefs((p) => p.update);
  return (
    <Row label={C.settingLabel} description={C.settingHelp}>
      <div className="flex items-center gap-2" data-usage-strip-setting>
        <Button size="xs" variant="outline" disabled={value === USAGE_STRIP.default} onClick={() => update({ usageStrip: USAGE_STRIP.default })}>{C.reset}</Button>
        <Segmented label={C.place} value={value} onValueChange={(v) => update({ usageStrip: v })}
          options={USAGE_STRIP.places.map((v) => ({ value: v, label: USAGE_STRIP.labels[v] }))} />
      </div>
    </Row>
  );
}
