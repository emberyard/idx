/**
 * IDX-2057: the person's starred models and their own "uncensored" marks, the one rule set the host (which owns the value), the Mac's
 * window (which keeps its older local copy as a fallback) and the phones share. Pure and browser-safe.
 */
export const MODEL_PICKS = {
  /** A star belongs to one agent; these are the agents a list can be kept for. */
  agents: ['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'acp'],
  modelMaxChars: 200,
  /** Newest first; one more star past this drops the oldest (the Mac's rule since ticket 1698). */
  starsPerAgent: 24,
  /** The one-time import may hand over more than a person can add by hand; it is never cut down to `starsPerAgent`. */
  storedStarsPerAgent: 200,
  /** Marks are never dropped to make room: past this a new one is refused. */
  marks: 2000,
} as const;

export type PickAgent = (typeof MODEL_PICKS.agents)[number];
export type Stars = Readonly<Record<string, readonly string[]>>;
export type Marks = Readonly<Record<string, boolean>>;
export interface ModelPicks { starred: Record<string, string[]>; marks: Record<string, boolean>; /** A Mac window has handed over what it kept before the host owned this. */ imported: boolean }
/** One change, as a window queues it while the host cannot take it. */
export type PickChange = { kind: 'star'; agent: string; model: string; on: boolean } | { kind: 'mark'; agent: string; model: string; mark: boolean | null };

export const EMPTY_PICKS: Readonly<ModelPicks> = { starred: {}, marks: {}, imported: false };

export const markKey = (agent: string, id: string): string => `${agent}:${id}`;

const isAgent = (a: string): boolean => (MODEL_PICKS.agents as readonly string[]).includes(a);
/** A model id a list may hold: not empty, not oversized, no control characters. */
export const validModelId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= MODEL_PICKS.modelMaxChars && !/[\u0000-\u001f\u007f]/.test(id);
const validMarkKey = (key: string): boolean => { const at = key.indexOf(':'); return at > 0 && isAgent(key.slice(0, at)) && validModelId(key.slice(at + 1)); };

/** Only the entries the rules allow, each once; anything else is left out (never an error: one bad entry must not lose the rest). */
export function cleanPicks(raw: { starred?: unknown; marks?: unknown }): { starred: Record<string, string[]>; marks: Record<string, boolean> } {
  const starred: Record<string, string[]> = {};
  if (typeof raw.starred === 'object' && raw.starred !== null) {
    for (const [agent, list] of Object.entries(raw.starred)) {
      if (!isAgent(agent) || !Array.isArray(list)) continue;
      const ids = [...new Set(list.filter(validModelId))].slice(0, MODEL_PICKS.storedStarsPerAgent);
      if (ids.length > 0) starred[agent] = ids;
    }
  }
  const marks: Record<string, boolean> = {};
  if (typeof raw.marks === 'object' && raw.marks !== null) {
    for (const [key, v] of Object.entries(raw.marks).filter(([k]) => validMarkKey(k)).slice(0, MODEL_PICKS.marks)) if (typeof v === 'boolean') marks[key] = v;
  }
  return { starred, marks };
}

/** Stars after setting one model on or off: its own agent's list only, newest first. Setting what already is so changes nothing. */
export function withStar(starred: Stars, agent: string, id: string, on: boolean): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(Object.entries(starred).map(([k, v]) => [k, [...v]] as const));
  const cur = out[agent] ?? [];
  if (cur.includes(id) === on) return out;
  // A list the import left longer than the cap keeps its length: one new star drops one old one, never a batch.
  const next = on ? [id, ...cur].slice(0, Math.max(MODEL_PICKS.starsPerAgent, cur.length)) : cur.filter((x) => x !== id);
  if (next.length === 0) delete out[agent]; else out[agent] = next;
  return out;
}

/** `null` takes the person's mark away (back to automatic). A new mark past the cap is not made. */
export function withMark(marks: Marks, agent: string, id: string, mark: boolean | null): Record<string, boolean> {
  const key = markKey(agent, id);
  const { [key]: old, ...rest } = marks;
  if (mark === null) return rest;
  return old === undefined && Object.keys(rest).length >= MODEL_PICKS.marks ? rest : { ...rest, [key]: mark };
}

/** The union of two copies: every star and every mark of both. What `held` already says wins, so an import never overrides a newer choice. */
export function unionPicks(held: { starred: Stars; marks: Marks }, more: { starred: Stars; marks: Marks }): { starred: Record<string, string[]>; marks: Record<string, boolean> } {
  const starred: Record<string, string[]> = Object.fromEntries(Object.entries(held.starred).map(([k, v]) => [k, [...v]] as const));
  for (const [agent, list] of Object.entries(more.starred)) starred[agent] = [...new Set([...(starred[agent] ?? []), ...list])].slice(0, MODEL_PICKS.storedStarsPerAgent);
  return { starred, marks: { ...Object.fromEntries(Object.entries(more.marks).slice(0, MODEL_PICKS.marks)), ...held.marks } };
}

export function applyChange<T extends { starred: Stars; marks: Marks }>(picks: T, c: PickChange): T {
  return c.kind === 'star' ? { ...picks, starred: withStar(picks.starred, c.agent, c.model, c.on) } : { ...picks, marks: withMark(picks.marks, c.agent, c.model, c.mark) };
}
