import { useEffect } from 'react';
import { AppState } from 'react-native';
import { socketUrlOf, type Connection } from '@idx/phone-core';
import { originsOf, refoundHost, type PairedHost } from '../hosts';
import { macFinder, type MacFinder } from './finder';

/**
 * IDX-1356: a Mac paired by finding it is looked for again while the app is in front. When its advert (same public id) resolves to an
 * address that is not the first one tried (its IP or port changed), that address goes first, is kept in the Keychain, and the live
 * connection uses it from now on without a reconnect. Away from home nothing is found, so nothing changes.
 */
export function startRefind(finder: MacFinder, host: PairedHost, conn: Pick<Connection, 'setUrls'>, heal = refoundHost): () => void {
  const id = host.find?.id;
  if (!id) return () => undefined;
  const tried = new Set<string>();
  let live = true;
  const stop = finder.browse({
    found: (mac) => {
      if (mac.id !== id || tried.has(mac.key)) return;
      tried.add(mac.key);
      void finder.originOf(mac.key).then(async (origin) => {
        if (!live || !origin) return;
        const updated = await heal(host.origin, origin).catch(() => null);
        if (live && updated) conn.setUrls(originsOf(updated).map(socketUrlOf));
      });
    },
    // Gone and back (the Mac restarted, maybe on another port): resolve it again.
    lost: (key) => { tried.delete(key); },
  });
  return () => { live = false; stop(); };
}

/** Browses while the app is active and the pairing has a find id; stops in the background. */
export function useRefind(conn: Pick<Connection, 'setUrls'>, host: PairedHost): void {
  const id = host.find?.id;
  useEffect(() => {
    const finder = macFinder();
    if (!finder || !id) return undefined;
    let stop: (() => void) | null = null;
    const run = (active: boolean): void => {
      if (active && !stop) stop = startRefind(finder, host, conn);
      if (!active && stop) { stop(); stop = null; }
    };
    run(AppState.currentState === 'active');
    const sub = AppState.addEventListener('change', (st) => run(st === 'active'));
    return () => { sub.remove(); run(false); };
    // One browse per pairing and connection; a new host object with the same pairing does not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, host.origin, id]);
}
