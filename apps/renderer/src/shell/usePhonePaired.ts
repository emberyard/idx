import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { useCatchUp } from '../store/resync';

const paired = (s: PhoneRemoteStatus | null | undefined): boolean | null => (s ? s.devices.length > 0 : null);

/** ticket 1899: is any phone paired with this Mac? Null until the host has said so. */
export function usePhonePaired(): boolean | null {
  const client = useClient();
  const [value, setValue] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    client.call('phone.status', {}).then((s) => { if (live) setValue(paired(s)); }, () => undefined);
    const off = client.on('phone.changed', (s) => setValue(paired(s)));
    return () => { live = false; off(); };
  }, [client]);
  useCatchUp('phone-paired', async () => { setValue(paired(await client.call('phone.status', {}))); });
  return value;
}
