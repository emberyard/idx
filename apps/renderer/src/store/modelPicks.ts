import { applyChange, cleanPicks, markKey, MODEL_PICKS, type ModelPicks, type PickChange } from '@idx/protocol/model-picks';
import { create } from 'zustand';
import { RENDERER } from '#config';
import type { HostClient } from '../host/rpc';
import { usePrefs } from '../theme/prefs';
import { registerSource } from './resync';

/**
 * ticket 2057: the host owns the starred models and the uncensored marks, so the Mac's windows and the phones show one list. This is the window's
 * side. What the window kept before (`starredModels`, `uncensoredMarks` in its prefs) is handed over as a union and then left as it is: the
 * fallback when the host is older or cannot be reached. A change made meanwhile is kept there and queued, then sent once the host answers.
 */
type Client = Pick<HostClient, 'call' | 'on'>;

/** The host's list; null until it has answered (an older host never does). */
export const useHostPicks = create<{ value: ModelPicks | null }>(() => ({ value: null }));
let client: Client | null = null;

const read = <T,>(key: string, fallback: T): T => {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback; } catch { return fallback; }
};
const write = (key: string, value: unknown): void => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* blocked: kept until the window closes */ } };

const same = (a: PickChange, b: PickChange): boolean => a.kind === b.kind && a.agent === b.agent && a.model === b.model;
const queued = (): PickChange[] => { const q = read<PickChange[]>(RENDERER.storage.picksPending, []); return Array.isArray(q) ? q : []; };
/** One entry per model and kind: only the latest says what the person wants. */
const queue = (c: PickChange): void => write(RENDERER.storage.picksPending, [...queued().filter((x) => !same(x, c)), c]);
const unqueue = (c: PickChange): void => write(RENDERER.storage.picksPending, queued().filter((x) => JSON.stringify(x) !== JSON.stringify(c)));

const apply = (value: ModelPicks): void => { useHostPicks.setState({ value }); };
const send = (to: Client, c: PickChange): Promise<ModelPicks> => (c.kind === 'star'
  ? to.call('modelPicks.setStar', { agent: c.agent as never, model: c.model, on: c.on })
  : to.call('modelPicks.setMark', { agent: c.agent as never, model: c.model, mark: c.mark }));

/** The window's older copy, changed only while the host cannot hold the change. */
function changeLocal(c: PickChange): void {
  const p = usePrefs.getState();
  const next = applyChange({ starred: p.starredModels, marks: p.uncensoredMarks }, c);
  p.update(c.kind === 'star' ? { starredModels: next.starred as Record<string, string[]> } : { uncensoredMarks: next.marks });
}

/** One change by the person: shown at once, then held by the host. */
export function changePicks(c: PickChange): void {
  const held = useHostPicks.getState().value;
  if (!held || !client) { changeLocal(c); queue(c); return; }
  useHostPicks.setState({ value: applyChange(held, c) });
  unqueue(c);
  send(client, c).then(apply, () => { queue(c); });
}

export const currentStars = (): Readonly<Record<string, readonly string[]>> => useHostPicks.getState().value?.starred ?? usePrefs.getState().starredModels;
export const currentMarks = (): Readonly<Record<string, boolean>> => useHostPicks.getState().value?.marks ?? usePrefs.getState().uncensoredMarks;
export const markOf = (agent: string, model: string): boolean | undefined => currentMarks()[markKey(agent, model)];

let flight: Promise<void> | null = null;
let failed = false;

function load(to: Client): Promise<void> {
  if (flight) return flight;
  const run = (async () => {
    try {
      let snap = await to.call('modelPicks.get', {});
      if (!snap?.starred) throw new Error('no list');
      // Once per window profile, and again if the host lost the list (a fresh or restored database). A union: repeating it removes nothing.
      if (!snap.imported || read<boolean>(RENDERER.storage.picksImported, false) !== true) {
        const p = usePrefs.getState();
        snap = await to.call('modelPicks.import', cleanPicks({ starred: p.starredModels, marks: p.uncensoredMarks }));
        write(RENDERER.storage.picksImported, true);
      }
      // One at a time from the head, so a change made while this runs goes too. Bounded, should storage refuse the removal.
      for (let n = 0, c = queued()[0]; c && n < MODEL_PICKS.marks; n += 1, c = queued()[0]) {
        snap = await send(to, c);
        unqueue(c);
      }
      apply(snap);
      failed = false;
    } catch { failed = true; /* older or unreachable host: the window's own copy stays what it shows */ } finally { flight = null; }
  })();
  flight = run;
  return run;
}

export function startModelPicksFeed(to: Client): { ready: Promise<void>; off: () => void } {
  client = to;
  const ready = load(to);
  const offs = [
    to.on('modelPicks.changed', apply),
    registerSource('model-picks', async () => {
      await load(to);
      // A host that never had the list is not a failed catch-up.
      if (failed && useHostPicks.getState().value) throw new Error('favourite models unreachable');
    }),
  ];
  return { ready, off: () => { offs.forEach((o) => o()); client = null; useHostPicks.setState({ value: null }); } };
}
