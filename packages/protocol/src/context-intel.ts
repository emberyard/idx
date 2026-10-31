import { CONTEXT_INTEL, type ContextLayerSource } from './config.js';
import { keysIn } from './sync-check.js';

/**
 * Ticket 757 slice 3: join already-read facts into Layers rows. No git, no files, no network.
 * A conflict is two dated rows on the same ticket or the same path whose claims differ.
 * The newest dated row on that key wins (`newest`). A row older than `CONTEXT_INTEL.staleAfterMs` is stale.
 */

export interface LayerFact {
  source: ContextLayerSource;
  claim: string;
  /** When this evidence was written. Null = we have no date, so it cannot conflict or go stale. */
  at: number | null;
  ticket?: string | null;
  path?: string | null;
}

export interface JoinedLayer {
  id: string;
  source: ContextLayerSource;
  claim: string;
  at: number | null;
  ageMs: number | null;
  stale: boolean;
  ticket: string | null;
  path: string | null;
  conflict: boolean;
  newest: boolean;
}

const norm = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** The first ticket key in a text, or null. */
export function layerTicket(text: string): string | null {
  return keysIn(text)[0] ?? null;
}

export function joinContextLayers(facts: readonly LayerFact[], now: number): JoinedLayer[] {
  const staleAfter = CONTEXT_INTEL.staleAfterMs;
  const built: JoinedLayer[] = facts.slice(0, CONTEXT_INTEL.maxRows).map((f, i) => {
    const at = f.at !== null && Number.isFinite(f.at) ? f.at : null;
    const ageMs = at === null ? null : Math.max(0, now - at);
    return {
      id: `${f.source}:${i}`,
      source: f.source,
      claim: f.claim,
      at,
      ageMs,
      stale: ageMs !== null && ageMs > staleAfter,
      ticket: f.ticket?.trim() ? f.ticket.trim() : null,
      path: f.path?.trim() ? f.path.trim() : null,
      conflict: false,
      newest: false,
    };
  });
  const groups = new Map<string, number[]>();
  const add = (key: string, i: number): void => {
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  };
  built.forEach((r, i) => {
    if (r.ticket) add(`t:${r.ticket}`, i);
    if (r.path) add(`p:${r.path}`, i);
  });
  for (const indexes of groups.values()) {
    const dated = indexes.filter((i) => built[i]!.at !== null);
    if (dated.length === 0) continue;
    const newestAt = Math.max(...dated.map((i) => built[i]!.at!));
    for (const i of dated) if (built[i]!.at === newestAt) built[i]!.newest = true;
    const claims = new Set(dated.map((i) => norm(built[i]!.claim)));
    if (dated.length >= 2 && claims.size >= 2) for (const i of dated) built[i]!.conflict = true;
  }
  return built.sort((a, b) => (b.at ?? -1) - (a.at ?? -1) || a.id.localeCompare(b.id));
}
