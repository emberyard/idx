import { GUIDE, LABS, SIMPLER } from '#config';
import { labAllows, labRow } from '@idx/protocol/labs';
import type { LabState } from '#config';
import type { LabRow, LabsSnapshot } from '@idx/protocol/schemas';
import { create } from 'zustand';
import type { HostClient } from '../host/rpc';
import { toast } from '../ui/Toast';

/**
 * ticket 708: Settings ▸ Labs, the renderer's side. The host owns the switches (settings table) and broadcasts `labs.changed`
 * to every window, so a flip in one window reaches all of them at once, with no restart. Until the host answers, or when
 * it cannot be reached, every feature reads Off (the safe answer).
 *
 * The API a feature uses:
 *  - `useLab(id)` in a component: `{ state, row, allows(ctx) }`, re-renders when the switch moves.
 *  - `labs.get(id)` / `labs.allows(id, ctx)` outside React (a store action, a timer).
 */
export type LabsLoad = 'loading' | 'ready' | 'unreachable';
interface LabsStore { snapshot: LabsSnapshot | null; load: LabsLoad }
export const useLabsStore = create<LabsStore>(() => ({ snapshot: null, load: 'loading' }));

type Ctx = { projectId?: string | null; count?: number };
export interface LabHandle { state: LabState; row: LabRow | undefined; allows: (ctx?: Ctx) => boolean }

function handle(snap: LabsSnapshot | null, id: string): LabHandle {
  const row = labRow(snap, id);
  return { state: row && !row.retired ? row.state : 'off', row, allows: (ctx = {}) => labAllows(row, ctx) };
}

export const labs = {
  get: (id: string): LabState => handle(useLabsStore.getState().snapshot, id).state,
  allows: (id: string, ctx: Ctx = {}): boolean => handle(useLabsStore.getState().snapshot, id).allows(ctx),
};

export function useLab(id: string): LabHandle {
  const row = useLabsStore((s) => labRow(s.snapshot, id));
  return handle(row ? { features: [row] } : null, id);
}

/**
 * ticket 737: Simpler layout ships On, so it is the one switch that reads On until the host answers (no flash of the old layout at start,
 * and the shipping default is what tests see). Off only when the host says so. Limited (projects) has no meaning for a layout: On.
 */
const simplerFrom = (row: LabRow | undefined): boolean => (row ? !row.retired && row.state !== 'off' : true);
/** ticket 205: the guide ships On, so it stays available until the host says Off. */
const guideFrom = (row: LabRow | undefined): boolean => (row ? !row.retired && row.state !== 'off' : true);
export const isGuideOn = (): boolean => guideFrom(labRow(useLabsStore.getState().snapshot, GUIDE.labId));
export function useGuideOn(): boolean {
  return useLabsStore((s) => guideFrom(labRow(s.snapshot, GUIDE.labId)));
}
export const isSimpler = (): boolean => simplerFrom(labRow(useLabsStore.getState().snapshot, SIMPLER.labId));
export function useSimpler(): boolean {
  return useLabsStore((s) => simplerFrom(labRow(s.snapshot, SIMPLER.labId)));
}
/** Tests and live checks: the switch as the host would report it (null = no answer yet). */
export function setSimplerForTest(on: boolean | null): void {
  const snap = useLabsStore.getState().snapshot;
  const others = (snap?.features ?? []).filter((f) => f.id !== SIMPLER.labId);
  if (on === null) { useLabsStore.setState({ snapshot: others.length > 0 ? { ...snap!, features: others } : null }); return; }
  const f = LABS.features.find((x) => x.id === SIMPLER.labId)!;
  const row = { id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships, limited: f.limited, state: on ? 'on' : 'off', projects: [], cap: null } as LabRow;
  useLabsStore.setState({ snapshot: { ...(snap ?? {}), features: [...others, row] } as LabsSnapshot, load: 'ready' });
}

let client: Pick<HostClient, 'call'> | null = null;
const apply = (snapshot: LabsSnapshot): void => { useLabsStore.setState({ snapshot, load: 'ready' }); };

async function load(c: Pick<HostClient, 'call'>): Promise<void> {
  try { apply(await c.call('labs.get', {})); } catch { useLabsStore.setState({ snapshot: null, load: 'unreachable' }); }
}

/** Moves one switch (Settings ▸ Labs). On a refusal the host's answer is read again, so the screen never shows a state the host does not have. */
export async function setLab(params: { id: string; state?: LabState; projects?: string[]; cap?: number | null }): Promise<void> {
  if (!client) return;
  try { apply(await client.call('labs.set', params)); } catch {
    toast({ title: LABS.copy.saveFailed, tone: 'error' });
    await load(client);
  }
}

/** Connects this window to the host's switches: first answer, then `labs.changed` from any window, and a re-read after a reconnect. */
export function startLabsFeed(c: Pick<HostClient, 'call' | 'on' | 'onStatus'>): () => void {
  client = c;
  void load(c);
  const offs = [
    c.on('labs.changed', apply),
    c.onStatus((s) => { if (s === 'open') void load(c); }),
  ];
  return () => { offs.forEach((o) => o()); if (client === c) client = null; };
}
