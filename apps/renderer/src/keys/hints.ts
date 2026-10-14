import { SHORTCUT_LEARNING } from '#config';
import { formatShortcut } from '../lib/format';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';

/** Local calendar day, `YYYY-MM-DD`. */
export function dayKey(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

type Seen = Record<string, string>;
/** Only chords are worth a tip: a bare Esc or Enter is not something to learn. */
export const isHintable = (keys: string): boolean => keys.includes('+') && !keys.includes('…');

/** True when `combo` has not been hinted on `day` yet. Pure: the caller stores the result. */
export function shouldHint(seen: Seen, combo: string, day: string, enabled: boolean): boolean {
  return enabled && isHintable(combo) && seen[combo] !== day;
}

function readSeen(): Seen {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SHORTCUT_LEARNING.hintSeenKey) ?? '{}');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Seen) : {};
  } catch { return {}; }
}

/**
 * ticket 167: the button or menu item you just clicked has a key: say so once, quietly, at most once per key per day.
 * `keys` comes from the SHORTCUTS table (the same string the menu or tooltip already shows).
 */
export function hintShortcut(keys: string | undefined, what: string, now: number = Date.now()): boolean {
  if (!keys) return false;
  const day = dayKey(now);
  const seen = readSeen();
  if (!shouldHint(seen, keys, day, usePrefs.getState().showShortcutHints)) return false;
  try { localStorage.setItem(SHORTCUT_LEARNING.hintSeenKey, JSON.stringify({ ...seen, [keys]: day })); } catch { /* storage unavailable: hint again later */ }
  toast({ title: `Shortcut: ${formatShortcut(keys)}`, description: what });
  return true;
}
