import { STOPPED_ASK } from '#config';

/**
 * ticket 371: what you chose on a question card but did not send yet. Kept per request (a permission id) in local storage so a stopped
 * chat's card still has your answer after the app restarts. Guarded: storage can be missing or full (then nothing is kept, nothing breaks).
 * Only plain choices (labels and typed text), never anything else; expired entries are dropped.
 */
export interface Picked { labels: string[]; other: boolean; otherText: string }

const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const key = (id: string): string => STOPPED_ASK.draftKeyPrefix + id;

/** A question's text, so a restored card can find the choice when the permission id is new. */
export function questionDraftId(sessionId: string, questions: readonly string[]): string {
  return `q:${sessionId}:${questions.join('\u0001')}`;
}

export function loadAnswerDraft(id: string, questions: number, now = Date.now()): Picked[] | null {
  try {
    const raw = storage()?.getItem(key(id));
    const v = raw ? (JSON.parse(raw) as { at?: unknown; picks?: unknown }) : null;
    if (!v || typeof v.at !== 'number' || now - v.at > STOPPED_ASK.draftTtlMs || !Array.isArray(v.picks) || v.picks.length !== questions) return null;
    const ok = v.picks.every((p: Picked) => p && Array.isArray(p.labels) && typeof p.other === 'boolean' && typeof p.otherText === 'string');
    return ok ? (v.picks as Picked[]) : null;
  } catch { return null; }
}

export function saveAnswerDraft(id: string, picks: readonly Picked[], now = Date.now()): void {
  try {
    const empty = picks.every((p) => p.labels.length === 0 && !p.other && p.otherText === '');
    if (empty) storage()?.removeItem(key(id));
    else storage()?.setItem(key(id), JSON.stringify({ at: now, picks }));
  } catch { /* full or blocked: the choice lives on the card for this run */ }
}

export function clearAnswerDraft(id: string): void {
  try { storage()?.removeItem(key(id)); } catch { /* nothing to clear */ }
}

/** Drops every question-text draft for a chat (the id key is cleared on its own). */
export function clearQuestionDrafts(sessionId: string): void {
  try {
    const s = storage();
    if (!s) return;
    const marker = key(questionDraftId(sessionId, []));
    for (let i = s.length - 1; i >= 0; i--) {
      const k = s.key(i);
      if (k?.startsWith(marker)) s.removeItem(k);
    }
  } catch { /* storage unavailable */ }
}

/** Drops drafts older than the limit (called once per run). */
export function pruneAnswerDrafts(now = Date.now()): void {
  try {
    const s = storage();
    if (!s) return;
    for (let i = s.length - 1; i >= 0; i--) {
      const k = s.key(i);
      if (!k || !k.startsWith(STOPPED_ASK.draftKeyPrefix)) continue;
      try { const v = JSON.parse(s.getItem(k) ?? '{}') as { at?: unknown }; if (typeof v.at !== 'number' || now - v.at > STOPPED_ASK.draftTtlMs) s.removeItem(k); } catch { s.removeItem(k); }
    }
  } catch { /* storage unavailable */ }
}
