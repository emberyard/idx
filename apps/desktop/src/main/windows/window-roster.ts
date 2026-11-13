import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { nodeAtomicIo, writeAtomic, type AtomicIo } from '../atomic-write';
import { WINDOW_PLACE } from '@idx/protocol/config';
import type { Rect } from './bounds';
import type { SavedWindow } from './types';

const Role = z.enum([WINDOW_PLACE.roleMain, WINDOW_PLACE.roleDetached]);
export type WindowRole = z.infer<typeof Role>;

const Entry = z.object({
  id: z.string().min(1),
  role: Role,
  bounds: z.object({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive() }),
  displayId: z.number().nullable(),
  originX: z.number(),
  originY: z.number(),
  projectIds: z.array(z.string()),
  activeProjectId: z.string().nullable(),
  closed: z.boolean(),
});
export type WindowRosterEntry = z.infer<typeof Entry>;

const round = (n: number): number => Math.round(n);
const boundsOf = (b: WindowRosterEntry['bounds']): Rect => ({ x: round(b.x), y: round(b.y), width: round(b.width), height: round(b.height) });

export function parseWindowRoster(raw: unknown): WindowRosterEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: WindowRosterEntry[] = [];
  for (const row of raw) {
    const r = Entry.safeParse(row);
    if (!r.success) continue;
    const bounds = boundsOf(r.data.bounds);
    if (bounds.width > 0 && bounds.height > 0) out.push({ ...r.data, bounds });
  }
  return out;
}

export function readWindowRoster(file: string): WindowRosterEntry[] {
  try {
    return parseWindowRoster(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return [];
  }
}

export function writeWindowRoster(file: string, entries: readonly WindowRosterEntry[], io: AtomicIo = nodeAtomicIo): void {
  try {
    writeAtomic(file, JSON.stringify(entries), io);
  } catch {
    // Best effort: the host rows still restore the windows; only the last unsaved place is lost.
  }
}

/**
 * The roster wins for place and role (it is written as the window moves, ahead of the debounced host save).
 * A window the user closed is dropped even if the host still has the old row. A window the host never heard
 * about (a crash just after it opened) is added from the roster.
 */
export function mergeRoster(saved: readonly SavedWindow[], roster: readonly WindowRosterEntry[]): SavedWindow[] {
  const byId = new Map(saved.map((w) => [w.id, { ...w, bounds: { ...w.bounds }, projectIds: [...w.projectIds] }]));
  for (const e of roster) {
    if (e.closed) { byId.delete(e.id); continue; }
    const cur = byId.get(e.id);
    const place = {
      [WINDOW_PLACE.roleKey]: e.role,
      [WINDOW_PLACE.displayKey]: e.displayId,
      [WINDOW_PLACE.originXKey]: e.originX,
      [WINDOW_PLACE.originYKey]: e.originY,
    };
    if (cur) {
      const layout = cur.layout && typeof cur.layout === 'object' ? { ...(cur.layout as Record<string, unknown>) } : {};
      // The roster is written on the change, before the host row. A crash leaves the host row holding the old projects.
      byId.set(e.id, { ...cur, bounds: { ...e.bounds }, projectIds: [...e.projectIds], activeProjectId: e.activeProjectId, layout: { ...layout, ...place } });
    } else if (e.projectIds.length > 0) {
      byId.set(e.id, { id: e.id, bounds: { ...e.bounds }, projectIds: [...e.projectIds], activeProjectId: e.activeProjectId, layout: place });
    }
  }
  return [...byId.values()];
}
