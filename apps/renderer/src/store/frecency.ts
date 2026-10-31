import { FRECENCY, type FrecencyKind } from '@idx/protocol/config-frecency';
import { create } from 'zustand';
import type { HostClient } from '../host/rpc';
import { labs, useLab } from './labs';

/**
 * ticket 539: frecency, the renderer's side. The host keeps the scores (Labs ▸ Frecency); this window holds the last answer per kind and
 * `noteOpen` tells the host about an open. Until the host answers, or while the switch is Off, `useFrecencyScores()` is null and every list
 * keeps its usual order. Scores are read when the switch moves, when the window gets focus and when ⌘K opens, never while a list is under
 * the pointer, so a row does not jump away from a click.
 */
export type FrecencyScores = Readonly<Record<FrecencyKind, Readonly<Record<string, number>>>>;
const EMPTY: FrecencyScores = { project: {}, chat: {}, file: {}, url: {} };
export const useFrecencyStore = create<{ scores: FrecencyScores }>(() => ({ scores: EMPTY }));

let client: Pick<HostClient, 'call'> | null = null;
export const setFrecencyClient = (c: Pick<HostClient, 'call'> | null): void => { client = c; };

/** Tell the host one thing was opened. Off, or no host: nothing happens. Never throws and never waits. */
export function noteOpen(kind: FrecencyKind, key: string, projectId?: string | null): void {
  if (!client || !key || labs.get(FRECENCY.labId) === 'off') return;
  client.call('frecency.record', { kind, key, ...(projectId ? { projectId } : {}) }).catch(() => undefined);
}

/** Read every kind's scores now (empty while Off). */
export async function refreshFrecency(c: Pick<HostClient, 'call'> | null = client): Promise<void> {
  if (!c || labs.get(FRECENCY.labId) === 'off') { useFrecencyStore.setState({ scores: EMPTY }); return; }
  try {
    const next: Record<string, Record<string, number>> = {};
    await Promise.all(FRECENCY.kinds.map(async (kind) => {
      const r = await c.call('frecency.scores', { kind });
      next[kind] = Object.fromEntries(r.scores.map((x) => [x.key, x.score]));
    }));
    useFrecencyStore.setState({ scores: next as unknown as FrecencyScores });
  } catch { /* keep the last answer */ }
}

/** The scores a list ranks by, or null (switch Off / nothing known yet): then the list keeps its usual order. */
export function useFrecencyScores(): FrecencyScores | null {
  const lab = useLab(FRECENCY.labId);
  const scores = useFrecencyStore((s) => s.scores);
  return lab.state === 'off' ? null : scores;
}
