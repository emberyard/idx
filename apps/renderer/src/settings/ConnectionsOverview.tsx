import { CONNECTIONS } from '#config';
import type { ConnectionsOverview as Overview } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useActions, useClient } from '../store/context';
import { Button, EmptyState } from '../ui';
import { FolderOpen, Unplug } from 'lucide-react';

/**
 * Ticket 203: the read-only half of Settings > Connections. It shows the last known state and one next step.
 * It never signs in, installs a CLI, pairs a phone, or changes a tool server.
 */
export function ConnectionsOverview({ reload }: { reload: number }) {
  const client = useClient();
  const actions = useActions();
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
  if (data === undefined) return <p className="text-sm text-muted-foreground">{c.reading}</p>;
  if (!data) return <EmptyState tone="error" icon={Unplug} title={c.unread} />;
  return (
    <div data-connections-overview className="flex flex-col gap-4">
      <section aria-label={c.projects} className="flex flex-col gap-2">
        <h2 className="section-title">{c.projects}</h2>
        {data.projects.length === 0 ? <EmptyState compact icon={FolderOpen} title={c.noProjects} /> : data.projects.map((p) => (
          <div key={p.id} data-connection-project={p.id} className="flex flex-col gap-2">
            <p className="text-sm font-medium">{p.name}</p>
            {p.servers.length === 0 ? <p className="text-sm text-muted-foreground">{c.noServers}</p> : (
              <ul className="flex flex-col gap-2">
                {p.servers.map((s) => (
                  <li key={s.name} data-connection-server={s.name} className="rounded-xl border border-border bg-card px-3 py-2 text-sm">{s.name} · {s.state}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </section>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{c.accountsLink}</span>
        <Button size="xs" variant="outline" onClick={() => actions.openSettings('profiles')}>{c.openAccounts}</Button>
        <span>{c.phoneLink}</span>
        <Button size="xs" variant="outline" onClick={() => actions.openSettings('phone')}>{c.openPhone}</Button>
      </p>
    </div>
  );
}
