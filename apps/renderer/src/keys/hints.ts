import { menuFeatureId, projectSlotKeys, SHORTCUT_LEARNING, shortcutFeatureId, type ShortcutId, shortcutInfo, keysFor } from '#config';
import { noteFeature } from '../usage/featureEvents';
import { formatShortcut } from '../lib/format';
import { usePrefs } from '../theme/prefs';
import { toast, useToasts } from '../ui/Toast';
import { idForCombo, recordClick, soft, recordKey, resetLearn, setMuted } from './hintEngine';
import { useLearn } from './learnStore';

const H = SHORTCUT_LEARNING.hints;
/** ticket 602: the pacing the user chose in Settings (Relentless by default). */
const pacing = () => H.modes[usePrefs.getState().shortcutHintMode];

/** Only chords are worth a tip: a bare Esc or Enter is not something to learn. */
export const isHintable = (keys: string): boolean => keys.includes('+') && !keys.includes('…');

// ---- the calm-moment check: not while typing, not while a chat is waiting on the user ----
let lastTypedAt = 0;
let attentionProbe: () => boolean = () => false;
/** The app registers how to tell that a chat is waiting on the user (the store is not global). Returns the unregister. */
export function setHintAttentionProbe(fn: () => boolean): () => void {
  attentionProbe = fn;
  return () => { attentionProbe = () => false; };
}
const isEditable = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['button', 'checkbox', 'radio', 'submit'].includes(el.type)));
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (!e.metaKey && !e.ctrlKey && e.key.length === 1 && isEditable(e.target)) lastTypedAt = Date.now();
  }, true);
}
const busy = (now: number): boolean => now - lastTypedAt < H.typingQuietMs || attentionProbe();

// ---- the same use seen twice (two mounted handlers, a menu command plus its key) counts once ----
const recent = new Map<string, number>();
function fresh(kind: 'click' | 'key', id: ShortcutId, now: number): boolean {
  const k = `${kind}:${id}`;
  const prev = recent.get(k);
  recent.set(k, now);
  return prev === undefined || now < prev || now - prev >= H.dedupeMs;
}

/** ticket 498: shortcuts hinted in this app session. In Normal none gets a second hint before the app restarts; Relentless ignores this (ticket 602). */
const sessionShown = new Set<ShortcutId>();
/** Test hook: a new app session. */
export const resetHintSession = (): void => { sessionShown.clear(); };

let hintToast: { id: string; off: () => void } | null = null;
function closeHint(): void { hintToast?.off(); hintToast = null; }

export function muteShortcut(id: ShortcutId, muted = true): void {
  const l = useLearn.getState();
  l.set(setMuted(l.state, id, muted));
}
export function turnOffAllHints(): void {
  usePrefs.getState().update({ showShortcutHints: false });
  toast({ title: SHORTCUT_LEARNING.copy.allOffDone, durationMs: H.modes.normal.dismissMs });
}
export function resetShortcutHints(): void {
  useLearn.getState().set(resetLearn());
  toast({ title: SHORTCUT_LEARNING.copy.resetDone });
}

function showHint(id: ShortcutId, keys: string, again: boolean): void {
  const C = SHORTCUT_LEARNING.copy;
  closeHint();
  const toastId = toast({
    title: (again ? C.tipAgain : C.tip)(shortcutInfo(id).label, formatShortcut(keys)),
    placement: 'bottom',
    durationMs: pacing().dismissMs,
    line: true,
    menu: [
      { label: C.dontShowAgain, onClick: () => muteShortcut(id) },
      { label: C.turnOffAll, onClick: turnOffAllHints },
    ],
  });
  // Esc dismisses it without taking focus; the key still does its normal job elsewhere.
  const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { useToasts.getState().dismiss(toastId); closeHint(); } };
  window.addEventListener('keydown', onKey, true);
  const timer = window.setTimeout(closeHint, pacing().dismissMs);
  hintToast = { id: toastId, off: () => { window.removeEventListener('keydown', onKey, true); window.clearTimeout(timer); } };
}

/**
 * ticket 183: a button, menu item or ⌘K row with a key was used. Counts it; once the count reaches the next threshold
 * (3, 8, 20, 50), shows one calm tip, never twice within the cooldown, never while typing. `keys` comes from the
 * SHORTCUTS table (the same string the menu or tooltip already shows). Returns whether a tip showed.
 */
export function hintShortcut(keys: string | undefined, _what?: string, now: number = Date.now()): boolean {
  if (!keys || !isHintable(keys)) return false;
  const id = idForCombo(keys);
  return id ? hintFor(id, keys, now) : false;
}

/** Counts one click-path use of `id` and shows its tip when due. `keys` is the chord to show. */
export function hintFor(id: ShortcutId, keys: string, now: number = Date.now()): boolean {
  if (!fresh('click', id, now)) return false;
  const l = useLearn.getState();
  const again = soft(l.state, id);
  // ticket 1190: at most once per shortcut ever, and at most one hint in a session. The click still counts.
  const blocked = sessionShown.size > 0 || (l.state.shown[id] ?? 0) >= 1;
  const { state, hint } = recordClick(l.state, id, { enabled: usePrefs.getState().showShortcutHints && !blocked, busy: busy(now), now, mode: usePrefs.getState().shortcutHintMode, sessionShown });
  l.set(state);
  if (hint) { sessionShown.add(id); showHint(id, keys, again); }
  return hint;
}

/**
 * ticket 498: switching by mouse is a hint trigger too. A project tab at position `slot` (1-based) teaches ⌘1…⌘9; a project beyond 9, a
 * project list row or a chat row teaches ⌘P (Switch project or chat). Call it only when the click really changes what is in front.
 */
export function hintSwitch(kind: 'project' | 'chat', slot?: number, now: number = Date.now()): boolean {
  if (kind === 'project' && slot !== undefined && slot >= 1 && slot <= 9) return hintFor('project.switch', projectSlotKeys(slot), now);
  return hintFor('project.quickSwitch', keysFor('project.quickSwitch'), now);
}

/**
 * ticket 638 (panels audit F8): a project tab click still counts for ⌘1…⌘9 (the guide's Learn these next) but never pops a tip: holding ⌘
 * shows each tab's number on the strip instead.
 */
export function countTabSwitch(now: number = Date.now()): void {
  if (!fresh('click', 'project.switch', now)) return;
  const l = useLearn.getState();
  l.set(recordClick(l.state, 'project.switch', { enabled: false, busy: false, now, mode: usePrefs.getState().shortcutHintMode, sessionShown }).state);
}

/** The user pressed the shortcut itself. Twice and it is learned: no more tips for it. */
export function recordKeyUse(id: ShortcutId, now: number = Date.now()): void {
  noteFeature(shortcutFeatureId(id), 'open', {}, now); // ticket 540: counted by name only, and only while Labs > Usage timeline is on
  if (!fresh('key', id, now)) return;
  const l = useLearn.getState();
  l.set(recordKey(l.state, id));
}

/** True when the key for `id` was pressed in the last moment (its native menu command arrives right after). */
export const keyJustUsed = (id: ShortcutId, now: number = Date.now()): boolean => {
  const t = recent.get(`key:${id}`);
  return t !== undefined && now - t < H.dedupeMs;
};

/**
 * A native menu command for `id`. The menu owns the accelerator, so a key press can arrive here instead of as a
 * keydown: a chord pressed in the last moment is the keyboard, otherwise it is a click in the menu bar.
 */
export function recordMenuUse(id: ShortcutId, keys: string | undefined, now: number = Date.now()): void {
  if (keyJustUsed(id, now)) return;
  noteFeature(menuFeatureId(id), 'open', {}, now);
  if (now - lastChordAt < H.dedupeMs) { recordKeyUse(id, now); return; }
  hintShortcut(keys, undefined, now);
}
let lastChordAt = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.length > 0) lastChordAt = Date.now(); }, true);
}
