import { CONNECTIONS } from '#config';
import type { ConnectionsOverview as Overview } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { SettingRow } from './row';
import { useCatchUp } from '../store/resync';

/**
 * Ticket 203 and 1165: the read-only half of Settings > Connections, as settings rows: the tool servers each project saved. It shows the last known
 * state. It never signs in, installs a CLI, pairs a phone, or changes a tool server. (The Accounts and Phone cross-link buttons are gone: both are one click away in the nav.)
 */
export function ConnectionsOverview({ reload }: { reload: number }) {
  const client = useClient();
  const [data, setData] = useState<Overview | null | undefined>(undefined);
  const c = CONNECTIONS.copy;
  useEffect(() => {
    let alive = true;
    setData(undefined);
    client.call('connections.overview', {}).then(
      (r) => { if (alive) setData(r ?? null); },
      () => { if (alive) setData(null); },
    );
    return () => { alive = false; };
  }, [client, reload]);
  useCatchUp('connections', async () => { setData((await client.call('connections.overview', {})) ?? null); });
  if (data === undefined) return <SettingRow label={c.reading} />;
  // ticket 1259 (pages): a failed read is a row like the others, its words in the error line (an icon floating over a red line read as broken).
  if (!data) return <SettingRow label={c.projects} error={c.unread} />;
  // ticket 1899: only projects that saved a server are listed; one with none has nothing to say here.
  return (
    <div data-connections-overview>
      {data.projects.filter((p) => p.servers.length > 0).map((p) => (
        <div key={p.id} data-connection-project={p.id}>
          {p.servers.map((s) => (
            <div key={s.name} data-connection-server={s.name}><SettingRow label={`${p.name} · ${s.name}`} legacyHelp={s.state} /></div>
          ))}
        </div>
      ))}
    </div>
  );
}
