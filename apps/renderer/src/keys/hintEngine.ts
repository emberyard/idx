import { SHORTCUT_LEARNING, SHORTCUTS, type ShortcutId } from '#config';

const H = SHORTCUT_LEARNING.hints;
export type HintMode = keyof typeof SHORTCUT_LEARNING.hints.modes;
const KNOWN: ReadonlySet<string> = new Set(SHORTCUTS.map((s) => s.id));

/** Per-shortcut learning state (ticket 183). Plain JSON; the caller persists it. */
export interface LearnState {
  /** Uses through a button, menu or ⌘K (the click path). */
  clicks: Partial<Record<ShortcutId, number>>;
  /** Uses through the keyboard. */
  keys: Partial<Record<ShortcutId, number>>;
  /** Hints shown so far. */
  shown: Partial<Record<ShortcutId, number>>;
  /** Learned: used by keyboard `learnedAfterKeyUses` times. A progress mark only: it does not silence the hint (ticket 498). */
  learned: Partial<Record<ShortcutId, true>>;
  /** "Don't remind me about this": the only permanent stop. Reversible in Settings and in the guide. */
  muted: Partial<Record<ShortcutId, true>>;
  /** ticket 498: clicks since the shortcut was learned or its last re-hint (only counted once learned or past the first hints). */
  since: Partial<Record<ShortcutId, number>>;
  /** ticket 498: how many times the hint has come back after learned / the first hints. Picks the next gap. */
  resurfaced: Partial<Record<ShortcutId, number>>;
  /** When the last hint (any shortcut) showed; 0 = never. */
  lastShownAt: number;
}
export const EMPTY_LEARN: LearnState = { clicks: {}, keys: {}, shown: {}, learned: {}, muted: {}, since: {}, resurfaced: {}, lastShownAt: 0 };

export interface HintContext {
  /** The master toggle (Settings ▸ General ▸ Show shortcut hints). */
  enabled: boolean;
  /** Typing in a text field, or a chat is waiting on the user: not a moment for a tip. */
  busy: boolean;
  now: number;
  /** ticket 602: pacing (cooldown, gaps, once per session). */
  mode: HintMode;
  /** ticket 498: shortcuts already hinted in this app session; in Normal none gets a second hint in one session. */
  sessionShown?: ReadonlySet<ShortcutId>;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function counts(raw: unknown): Partial<Record<ShortcutId, number>> {
  const out: Record<string, number> = {};
  if (isRecord(raw)) for (const [k, v] of Object.entries(raw)) if (KNOWN.has(k) && num(v) > 0) out[k] = num(v);
  return out;
}
function flags(raw: unknown): Partial<Record<ShortcutId, true>> {
  const out: Record<string, true> = {};
  if (isRecord(raw)) for (const [k, v] of Object.entries(raw)) if (KNOWN.has(k) && v === true) out[k] = true;
  return out;
}
/** Stored state is untrusted (older builds, hand edits): keep known ids and sane numbers only. */
export function sanitizeLearn(raw: unknown): LearnState {
  const r = isRecord(raw) ? raw : {};
  return { clicks: counts(r.clicks), keys: counts(r.keys), shown: counts(r.shown), learned: flags(r.learned), muted: flags(r.muted), since: counts(r.since), resurfaced: counts(r.resurfaced), lastShownAt: num(r.lastShownAt) };
}

const omit = (m: Partial<Record<ShortcutId, number>>, id: ShortcutId): Partial<Record<ShortcutId, number>> => { const o = { ...m }; delete o[id]; return o; };
const bump = (m: Partial<Record<ShortcutId, number>>, id: ShortcutId): Partial<Record<ShortcutId, number>> => ({ ...m, [id]: (m[id] ?? 0) + 1 });

/** Past the first hints, or learned: the hint now comes back on further clicks (ticket 498). There is no cap on how often (ticket 602); only mute stops it. */
export const soft = (st: LearnState, id: ShortcutId): boolean => st.learned[id] === true || (st.shown[id] ?? 0) >= H.clickThresholds.length;
/** Clicks (since learned / the last re-hint) after which the hint returns: Normal 5, 15, 40, 40 again; Relentless 3 every time. */
export function resurfaceGap(resurfaced: number, mode: HintMode = H.defaultMode): number {
  const g = H.modes[mode].resurfaceAfterClicks;
  return g[Math.min(resurfaced, g.length - 1)] ?? 0;
}

/** True when the next hint for `id` is due now: threshold (or re-hint gap) reached, not muted, calm moment, cooldown over, not yet hinted this session. */
export function hintDue(st: LearnState, id: ShortcutId, ctx: HintContext): boolean {
  const M = H.modes[ctx.mode];
  if (!ctx.enabled || ctx.busy || st.muted[id] || (M.oncePerSession && ctx.sessionShown?.has(id))) return false;
  if (!(st.lastShownAt === 0 || ctx.now - st.lastShownAt >= M.cooldownMs)) return false;
  if (soft(st, id)) return (st.since[id] ?? 0) >= resurfaceGap(st.resurfaced[id] ?? 0, ctx.mode);
  const need = H.clickThresholds[st.shown[id] ?? 0];
  return need !== undefined && (st.clicks[id] ?? 0) >= need;
}

/** A click-path use. Returns the new state and whether to show a hint now (the shown count is already advanced). */
export function recordClick(st: LearnState, id: ShortcutId, ctx: HintContext): { state: LearnState; hint: boolean } {
  const wasSoft = soft(st, id);
  const next: LearnState = { ...st, clicks: bump(st.clicks, id), since: wasSoft ? bump(st.since, id) : st.since };
  if (!hintDue(next, id, ctx)) return { state: next, hint: false };
  const again = wasSoft;
  return {
    state: {
      ...next, shown: bump(next.shown, id), lastShownAt: ctx.now,
      since: omit(next.since, id),
      resurfaced: again ? bump(next.resurfaced, id) : next.resurfaced,
    },
    hint: true,
  };
}

/** A keyboard use. After `learnedAfterKeyUses` the shortcut is learned: a progress mark; the hint returns only if the mouse keeps being used. */
export function recordKey(st: LearnState, id: ShortcutId): LearnState {
  const keys = bump(st.keys, id);
  if (st.learned[id]) return { ...st, keys, since: omit(st.since, id) }; // using the key again: the click count starts over
  if ((keys[id] ?? 0) < H.learnedAfterKeyUses) return { ...st, keys };
  return { ...st, keys, learned: { ...st.learned, [id]: true }, since: omit(st.since, id) };
}

export function setMuted(st: LearnState, id: ShortcutId, muted: boolean): LearnState {
  const m = { ...st.muted };
  if (muted) m[id] = true; else delete m[id];
  return { ...st, muted: m };
}

/** Settings ▸ Reset shortcut hints: start counting again. */
export const resetLearn = (): LearnState => EMPTY_LEARN;

/** Most-clicked actions that have a key and are not learned yet, for the guide's "Learn these next". */
export function learnNext(st: LearnState, limit: number = H.learnNextCount): { id: ShortcutId; clicks: number }[] {
  return (Object.entries(st.clicks) as [ShortcutId, number][])
    .filter(([id, n]) => n > 0 && !st.learned[id])
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, clicks]) => ({ id, clicks }));
}

/** The shortcut a combo (as the SHORTCUTS table spells it) belongs to: an app-scope chord first. */
export function idForCombo(combo: string): ShortcutId | null {
  const rows = SHORTCUTS.filter((s) => (s.keys as readonly string[]).includes(combo));
  return (rows.find((s) => s.scope === 'app') ?? rows[0])?.id ?? null;
}
