import { SHORTCUT_LEARNING, SHORTCUTS, type ShortcutId } from '#config';

const H = SHORTCUT_LEARNING.hints;
const KNOWN: ReadonlySet<string> = new Set(SHORTCUTS.map((s) => s.id));

/** Per-shortcut learning state (ticket 183). Plain JSON; the caller persists it. */
export interface LearnState {
  /** Uses through a button, menu or ⌘K (the click path). */
  clicks: Partial<Record<ShortcutId, number>>;
  /** Uses through the keyboard. */
  keys: Partial<Record<ShortcutId, number>>;
  /** Hints shown so far. */
  shown: Partial<Record<ShortcutId, number>>;
  /** Learned: used by keyboard `learnedAfterKeyUses` times. */
  learned: Partial<Record<ShortcutId, true>>;
  /** "Don't show again for this shortcut". */
  muted: Partial<Record<ShortcutId, true>>;
  /** When the last hint (any shortcut) showed; 0 = never. */
  lastShownAt: number;
}
export const EMPTY_LEARN: LearnState = { clicks: {}, keys: {}, shown: {}, learned: {}, muted: {}, lastShownAt: 0 };

export interface HintContext {
  /** The master toggle (Settings ▸ General ▸ Show shortcut hints). */
  enabled: boolean;
  /** Typing in a text field, or a chat is waiting on the user: not a moment for a tip. */
  busy: boolean;
  now: number;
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
  return { clicks: counts(r.clicks), keys: counts(r.keys), shown: counts(r.shown), learned: flags(r.learned), muted: flags(r.muted), lastShownAt: num(r.lastShownAt) };
}

const bump = (m: Partial<Record<ShortcutId, number>>, id: ShortcutId): Partial<Record<ShortcutId, number>> => ({ ...m, [id]: (m[id] ?? 0) + 1 });

/** Hints this shortcut may still get. */
const budget = (): number => Math.min(H.maxPerShortcut, H.clickThresholds.length);

/** True when the next hint for `id` is due now: threshold reached, not capped / learned / muted, calm moment, cooldown over. */
export function hintDue(st: LearnState, id: ShortcutId, ctx: HintContext): boolean {
  if (!ctx.enabled || ctx.busy || st.learned[id] || st.muted[id]) return false;
  const shown = st.shown[id] ?? 0;
  if (shown >= budget()) return false;
  const need = H.clickThresholds[shown];
  if (need === undefined || (st.clicks[id] ?? 0) < need) return false;
  return st.lastShownAt === 0 || ctx.now - st.lastShownAt >= H.cooldownMs;
}

/** A click-path use. Returns the new state and whether to show a hint now (the shown count is already advanced). */
export function recordClick(st: LearnState, id: ShortcutId, ctx: HintContext): { state: LearnState; hint: boolean } {
  const next: LearnState = { ...st, clicks: bump(st.clicks, id) };
  if (!hintDue(next, id, ctx)) return { state: next, hint: false };
  return { state: { ...next, shown: bump(next.shown, id), lastShownAt: ctx.now }, hint: true };
}

/** A keyboard use. After `learnedAfterKeyUses` the shortcut is learned and never hinted again. */
export function recordKey(st: LearnState, id: ShortcutId): LearnState {
  const keys = bump(st.keys, id);
  return (keys[id] ?? 0) >= H.learnedAfterKeyUses ? { ...st, keys, learned: { ...st.learned, [id]: true } } : { ...st, keys };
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
