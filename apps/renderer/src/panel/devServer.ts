import { useEffect, useState } from 'react';
import { DEV_SERVER } from '@idx/protocol/config-desktop';
import { type DevServer, preload } from '../host/preload';
import { hostClient, useHostUi } from '../host/hostSession';

/**
 * ticket 65: the project's running dev servers, as main finds them: TCP ports LISTENING right now, owned by a process in
 * the project's folder (or started from it), that answer HTTP. Printed text is never read, so a hook banner such as
 * claude-mem's "View @ http://localhost:37701" is not a dev server. Live: a server that starts or stops updates this.
 */
export function useDevServers(projectId: string): DevServer[] {
  const remote = useHostUi((s) => s.remote);
  const [servers, setServers] = useState<DevServer[]>([]);
  useEffect(() => {
    if (!projectId) { setServers([]); return undefined; } // no project yet: do not ask main with an empty id
    let live = true;
    let pushed = false; // a live event is newer than the first fetch: never let the fetch overwrite it
    setServers([]);
    if (remote && preload().hosts) {
      const client = hostClient();
      if (!client) return () => { live = false; };
      void client.call('host.previewPorts', {}).then(async (listed) => {
        const next: DevServer[] = [];
        for (const row of listed.ports) {
          const preview = await preload().hosts?.preview(row.port).catch(() => null);
          if (preview) next.push({ url: preview.url, port: row.port, pid: row.pid, process: 'app' });
        }
        if (live && !pushed) setServers(next);
      }).catch(() => { if (live) setServers([]); });
      return () => { live = false; };
    }
    void preload().browser.devServers(projectId).then((s) => { if (live && !pushed) setServers(s); });
    const off = preload().browser.onDevServers(projectId, (s) => { pushed = true; setServers(s); });
    // Main scans often only while someone is asking: keep asking while the list is on screen. Changes arrive as events.
    const asking = window.setInterval(() => { if (document.visibilityState !== 'hidden') void preload().browser.devServers(projectId); }, DEV_SERVER.scanIntervalMs);
    return () => { live = false; off(); window.clearInterval(asking); };
  }, [projectId, remote]);
  return servers;
}

/** "localhost:5173" for a server URL. */
export const hostPort = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
