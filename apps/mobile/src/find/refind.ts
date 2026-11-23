import { useEffect } from 'react';
import { AppState } from 'react-native';
import { socketUrlOf, type Connection } from '@idx/phone-core';
import { originsOf, refoundHost, type PairedHost } from '../hosts';
import { macFinder, type MacFinder } from './finder';
import { linkOpensAt } from './probe';

/**
 * IDX-1356: a SEALED pairing with a Mac that has a find id is looked for again while the app is in front (R4-8: never a plain one; a
 * plain pairing's bearer token must never go to a found address). A found address (same public id, not the first one tried) is checked
 * first: only when this pairing's sealed link opens there (which only the real Mac can do) does it go first, get kept in the Keychain and
 * reach the live connection. The check runs beside the normal connect, so a found address that fails delays nothing and never counts as
 * a refusal (no "pair again" from a fake advert). Away from home nothing is found, so nothing changes.
 */
export function startRefind(finder: MacFinder, host: PairedHost, conn: Pick<Connection, 'setUrls'>, heal = refoundHost, probe = linkOpensAt): () => void {
  const id = host.find?.id;
  if (!id || !host.link) return () => undefined;
  const tried = new Set<string>();
  let live = true;
  const stop = finder.browse({
    found: (mac) => {
      if (mac.id !== id || tried.has(mac.key)) return;
      tried.add(mac.key);
      void finder.originOf(mac.key).then(async (origin) => {
        if (!live || !origin || originsOf(host)[0] === origin) return;
        if (!(await probe(host, origin).catch(() => false)) || !live) return;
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
  const id = host.link ? host.find?.id : undefined;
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
