import { paintsStream, densityOf, type TileLayout } from '@idx/protocol/tiles';
import type { SessionEvent } from '../host/rpc';

/**
 * Ticket 519: a background tile does not paint a live stream. Glance never does. Full does only while focused.
 * Compact keeps a short read-only tail, so its deltas still apply. Status and other events always apply, so a
 * paused tile's status dot stays true and focusing it shows the chat at once (the host still holds the text).
 */
export const tileStreamStats = { dropped: 0, kept: 0 };

export function resetTileStreamStats(): void {
  tileStreamStats.dropped = 0;
  tileStreamStats.kept = 0;
}

export function tilePaints(view: string, layout: TileLayout, projectId: string | null): boolean {
  if (view !== 'tiles' || !projectId || !layout.projects.includes(projectId)) return true;
  return paintsStream(densityOf(layout, projectId), layout.focus === projectId);
}

/** False = drop this delta. Anything that is not a streaming delta is kept. */
export function acceptTileDelta(ev: SessionEvent, view: string, layout: TileLayout, projectId: string | null): boolean {
  if (ev.type !== 'delta') return true;
  const ok = tilePaints(view, layout, projectId);
  if (ok) tileStreamStats.kept += 1;
  else tileStreamStats.dropped += 1;
  return ok;
}
