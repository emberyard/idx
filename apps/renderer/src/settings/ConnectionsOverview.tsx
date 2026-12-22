import { CONNECTIONS } from '#config';
import type { ConnectionsOverview as Overview } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { SettingRow } from './row';
import { Truncate } from '../ui';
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
  const none = data.projects.filter((p) => p.servers.length === 0);
  return (
    <div data-connections-overview>
      {data.projects.length === 0 ? <SettingRow label={c.noProjects} /> : data.projects.filter((p) => p.servers.length > 0).map((p) => (
        <div key={p.id} data-connection-project={p.id}>
          {p.servers.map((s) => (
            <div key={s.name} data-connection-server={s.name}><SettingRow label={`${p.name} · ${s.name}`} legacyHelp={s.state} /></div>
          ))}
        </div>
      ))}
      {/* ticket 1327: projects with nothing saved are one row that names them, not a row each. */}
      {none.length === 1 ? <div data-connection-project={none[0]!.id}><SettingRow label={none[0]!.name} help={c.noServers} /></div> : null}
      {none.length > 1 ? <div data-connection-none={none.length}><SettingRow label={c.noServersIn(none.length)} legacyHelp={<Truncate text={none.map((p) => p.name).join(', ')} />} /></div> : null}
    </div>
  );
}
