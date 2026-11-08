import { SMART_TITLES, type SmartTitleEngine } from '@idx/protocol/config';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Row } from './parts';
import { Segmented, toast } from '../ui';

const C = SMART_TITLES.copy;

/** Settings > Chats. Off until chosen. The caps and the price note stay next to the control. */
export function SmartTitleSettings() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const engine = settings.data?.smartTitles ?? SMART_TITLES.defaultEngine;
  const set = (next: SmartTitleEngine) => {
    void client.call('settings.set', { smartTitles: next }).then(settings.retry, (err: unknown) => {
      toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
    });
  };
  return (
    <Row label={C.settingsLabel} description={`${C.settingsHelp} ${C.caps(SMART_TITLES.dailyCap)} ${C.costNote(SMART_TITLES.usdInPerMillion, SMART_TITLES.usdOutPerMillion, SMART_TITLES.typicalInTokens, SMART_TITLES.typicalOutTokens)}`}>
      <Segmented label={C.settingsLabel} value={engine} onValueChange={(v) => set(v as SmartTitleEngine)}
        options={[
          { value: 'off', label: C.off },
          { value: 'local', label: C.local },
          { value: 'gemini', label: C.gemini },
        ]} />
    </Row>
  );
}
