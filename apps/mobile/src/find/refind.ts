import { useEffect } from 'react';
import { AppState } from 'react-native';
import { socketUrlOf, type Connection } from '@idx/phone-core';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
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
/**
 * R5-5 / R6-2: probing found addresses, per pairing (by device id), shared by every browse of it. One probe at a time; at most
 * `PHONE_FIND.refind.per10Min` in 10 minutes. Found addresses wait in a small queue (`queue` distinct entries, oldest first), so a newer
 * advert never pushes an older one out; a failed address stays queued and is tried again after its own pause (doubling from `backoffMs`
 * to `backoffMaxMs`). When the queue is full a new address replaces the entry that has failed most, never one not yet tried. A spoofed
 * advert therefore costs at most the capped probes and cannot keep the real Mac's new address from being tried.
 */
type Entry = { origin: string; fails: number; notBefore: number };
type ProbeState = { busy: boolean; at: number[]; queue: Entry[]; kick: (() => void) | null };
const probes = new Map<string, ProbeState>();
/** Tests only. */
export function resetRefindProbes(): void { probes.clear(); }

export function startRefind(finder: MacFinder, host: PairedHost, conn: Pick<Connection, 'setUrls'>, heal = refoundHost, probe = linkOpensAt, now: () => number = Date.now): () => void {
  const id = host.find?.id;
  if (!id || !host.link) return () => undefined;
  const R = PHONE_FIND.refind;
  let st = probes.get(host.deviceId);
  if (!st) { st = { busy: false, at: [], queue: [], kick: null }; probes.set(host.deviceId, st); }
  const state = st;
  const tried = new Set<string>();
  let live = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const pump = (): void => {
    if (!live || state.busy || state.queue.length === 0) return;
    const t = now();
    state.at = state.at.filter((x) => t - x < R.windowMs);
    const capWait = state.at.length >= R.per10Min ? state.at[0]! + R.windowMs - t : 0;
    const ready = state.queue.find((e) => e.notBefore <= t);
    const wait = Math.max(capWait, ready ? 0 : Math.min(...state.queue.map((e) => e.notBefore)) - t);
    if (wait > 0 || !ready) {
      if (!timer) timer = setTimeout(() => { timer = null; pump(); }, Math.max(wait, 1));
      return;
    }
    state.busy = true;
    state.at.push(t);
    void probe(host, ready.origin).catch(() => false).then(async (ok) => {
      if (ok) {
        state.queue = [];
        if (live) {
          const updated = await heal(host.origin, ready.origin).catch(() => null);
          if (live && updated) conn.setUrls(originsOf(updated).map(socketUrlOf));
        }
      } else {
        ready.fails += 1;
        ready.notBefore = now() + Math.min(R.backoffMs * 2 ** (ready.fails - 1), R.backoffMaxMs);
        // Back of the line: every other waiting address goes before it is tried again.
        state.queue = [...state.queue.filter((e) => e !== ready), ready];
      }
      state.busy = false;
      state.kick?.();
    });
  };
  const check = (origin: string): void => {
    state.kick = pump;
    if (!state.queue.some((e) => e.origin === origin)) {
      if (state.queue.length >= R.queue) {
        const worst = state.queue.reduce((a, b) => (b.fails > a.fails ? b : a));
        if (worst.fails === 0) return; // all waiting addresses are untried: the newest waits for a later advert
        state.queue = state.queue.filter((e) => e !== worst);
      }
      state.queue.push({ origin, fails: 0, notBefore: 0 });
    }
    pump();
  };
  const stop = finder.browse({
    found: (mac) => {
      if (mac.id !== id || tried.has(mac.key)) return;
      tried.add(mac.key);
      void finder.originOf(mac.key).then((origin) => {
        if (!live || !origin || originsOf(host)[0] === origin) return;
        check(origin);
      });
    },
    // Gone and back (the Mac restarted, maybe on another port): resolve it again.
    lost: (key) => { tried.delete(key); },
  });
  return () => {
    live = false;
    if (timer) clearTimeout(timer);
    if (state.kick === pump) state.kick = null;
    stop();
  };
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
