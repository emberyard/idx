import { CONNECTIONS } from '#config';
import type { ConnectionsOverview as Overview } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';

/**
 * Ticket 203: the read-only half of Settings > Connections. It shows the last known state and one next step.
 * It never signs in, installs a CLI, pairs a phone, or changes a tool server.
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
  if (data === undefined) return <p className="text-sm text-muted-foreground">{c.reading}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">{c.unread}</p>;
  return (
    <div data-connections-overview className="flex flex-col gap-4">
      <section aria-label={c.accounts} className="flex flex-col gap-1">
        <h2 className="section-title">{c.accounts}</h2>
        {data.accounts.length === 0 ? <p className="text-sm text-muted-foreground">{c.noAccounts}</p> : (
          <ul className="flex flex-col gap-1">
            {data.accounts.map((a) => (
              <li key={a.id} data-connection-account={a.id} className="text-sm">
                {a.label} · {a.cli} · {a.signIn} · {a.plan} · {a.lastCheck}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={c.projects} className="flex flex-col gap-1">
        <h2 className="section-title">{c.projects}</h2>
        {data.projects.length === 0 ? <p className="text-sm text-muted-foreground">{c.noProjects}</p> : data.projects.map((p) => (
          <div key={p.id} data-connection-project={p.id}>
            <p className="text-sm font-medium">{p.name}</p>
            {p.servers.length === 0 ? <p className="text-sm text-muted-foreground">{c.noServers}</p> : (
              <ul>
                {p.servers.map((s) => <li key={s.name} data-connection-server={s.name} className="text-sm">{s.name} · {s.state}</li>)}
              </ul>
            )}
          </div>
        ))}
      </section>
      <section aria-label={c.phone} data-connection-phone className="flex flex-col gap-1">
        <h2 className="section-title">{c.phone}</h2>
        <p className="text-sm">{data.phone.line}</p>
      </section>
      <section aria-label={c.clis} className="flex flex-col gap-1">
        <h2 className="section-title">{c.clis}</h2>
        <ul>
          {data.clis.map((cli) => (
            <li key={cli.id} data-connection-cli={cli.id} className="text-sm">
              {cli.label} · {cli.version}{cli.hint ? ` · ${cli.hint}` : ''}
            </li>
          ))}
        </ul>
      </section>
      <p data-testid="connections-next" className="text-sm font-medium">{c.next}: {data.next}</p>
    </div>
  );
}
