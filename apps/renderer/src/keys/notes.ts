import { SHORTCUT_LEARNING, SHORTCUTS, type ShortcutId, shortcutInfo } from '#config';
import { formatShortcut } from '../lib/format';

export interface ShortcutNote { note: string; at: number }
export type ShortcutNotes = Partial<Record<ShortcutId, ShortcutNote>>;

const KNOWN: ReadonlySet<string> = new Set(SHORTCUTS.map((s) => s.id));

/** Stored notes are untrusted (hand edits, older builds): keep only known ids with non-empty text. */
export function sanitizeNotes(raw: unknown): ShortcutNotes {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, ShortcutNote> = {};
  for (const [id, v] of Object.entries(raw)) {
    if (!KNOWN.has(id) || typeof v !== 'object' || v === null) continue;
    const { note, at } = v as { note?: unknown; at?: unknown };
    if (typeof note === 'string' && note.trim() !== '') out[id] = { note: note.slice(0, SHORTCUT_LEARNING.noteMaxChars), at: typeof at === 'number' ? at : 0 };
  }
  return out as ShortcutNotes;
}

export function loadNotes(): ShortcutNotes {
  try { return sanitizeNotes(JSON.parse(localStorage.getItem(SHORTCUT_LEARNING.notesKey) ?? '{}')); } catch { return {}; }
}

/** Saves (or, with empty text, removes) the note for `id` and returns the new set. */
export function saveNote(id: ShortcutId, text: string, now: number = Date.now()): ShortcutNotes {
  const next = { ...loadNotes() };
  const t = text.trim().slice(0, SHORTCUT_LEARNING.noteMaxChars);
  if (t === '') delete next[id]; else next[id] = { note: t, at: now };
  try { localStorage.setItem(SHORTCUT_LEARNING.notesKey, JSON.stringify(next)); } catch { /* storage unavailable */ }
  return next;
}

/** The text Rahul pastes into the chat: one line per shortcut, with its id so it can be found in the table. */
export function notesAsText(notes: ShortcutNotes): string {
  const lines = SHORTCUTS.flatMap((s) => {
    const n = notes[s.id];
    return n ? [`- ${shortcutInfo(s.id).label} [${s.id}] ${s.keys.map((k) => formatShortcut(k)).join(' / ')}: ${n.note}`] : [];
  });
  return lines.length === 0 ? '' : `Shortcut notes:\n${lines.join('\n')}`;
}
