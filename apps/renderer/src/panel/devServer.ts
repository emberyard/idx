import { useEffect, useState } from 'react';
import { type DevServer, preload } from '../host/preload';

/**
 * ticket 65: the project's running dev servers, as main finds them: TCP ports LISTENING right now, owned by a process in
 * the project's folder (or started from it), that answer HTTP. Printed text is never read, so a hook banner such as
 * claude-mem's "View @ http://localhost:37701" is not a dev server. Live: a server that starts or stops updates this.
 */
export function useDevServers(projectId: string): DevServer[] {
  const [servers, setServers] = useState<DevServer[]>([]);
  useEffect(() => {
    if (!projectId) { setServers([]); return undefined; } // no project yet: do not ask main with an empty id
    let live = true;
    let pushed = false; // a live event is newer than the first fetch: never let the fetch overwrite it
    setServers([]);
    void preload().browser.devServers(projectId).then((s) => { if (live && !pushed) setServers(s); });
    const off = preload().browser.onDevServers(projectId, (s) => { pushed = true; setServers(s); });
    return () => { live = false; off(); };
  }, [projectId]);
  return servers;
}

/** "localhost:5173" for a server URL. */
export const hostPort = (url: string): string => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
