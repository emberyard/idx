import { USAGE_READERS } from '#config';
import type { HostSettings } from '@idx/protocol/schemas';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Switch, toast } from '../ui';
import { Row } from './parts';

const ROWS = [USAGE_READERS.agy, USAGE_READERS.grok, USAGE_READERS.cursor] as const;

/** Ticket 747: per-CLI plan-usage switches. Absent in settings is off. */
export function UsageReaderRows() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const data = settings.data;
  const set = (key: typeof ROWS[number]['setting'], on: boolean) => {
    void client.call('settings.set', { [key]: on } as Partial<HostSettings>).then(settings.retry, (err: unknown) => {
      toast({ title: "Setting wasn't saved", description: errorMessage(err), tone: 'error' });
    });
  };
  return (
    <>
      {ROWS.map((row) => (
        <Row key={row.setting} label={row.label} description={row.hint}>
          <Switch aria-label={row.label} checked={data?.[row.setting] === true} disabled={settings.status !== 'ready'}
            onChange={(e) => set(row.setting, e.target.checked)} />
        </Row>
      ))}
    </>
  );
}
