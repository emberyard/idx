import { CHAT_HISTORY } from '#config';
import { poppedSession } from './selectors';
import type { IdxState } from './store';

/**
 * ticket 697: Back / Forward between chats. One window's trail of the places it opened: a chat, or a project's blank composer
 * (`sessionId` null). `index` is where you are; Back / Forward move it without adding anything. A new place opened from there
 * drops what was ahead, like a browser. Pure functions: the store wiring is in actions.ts, the keys in useGlobalShortcuts.
 */
export interface HistoryPlace { projectId: string; sessionId: string | null }

/** ticket 1388: the start screen (New chat with no project, the page the app opens on) is a place in the trail too, so Back / Forward reach it. */
export const START_PLACE_ID = '~start';
export const START_PLACE: HistoryPlace = Object.freeze({ projectId: START_PLACE_ID, sessionId: null }) as HistoryPlace;
export const isStartPlace = (p: HistoryPlace): boolean => p.projectId === START_PLACE_ID;
export interface ChatHistory { places: HistoryPlace[]; index: number }

export const EMPTY_CHAT_HISTORY: ChatHistory = Object.freeze({ places: [], index: -1 }) as ChatHistory;

const same = (a: HistoryPlace | undefined, b: HistoryPlace): boolean => a !== undefined && a.projectId === b.projectId && a.sessionId === b.sessionId;

/** Opening `place`: no-op when it is where you already are; else the forward part is dropped and the oldest places fall off the cap. */
export function pushPlace(h: ChatHistory, place: HistoryPlace, max: number = CHAT_HISTORY.max): ChatHistory {
  if (same(h.places[h.index], place)) return h;
  let places = [...h.places.slice(0, h.index + 1), place];
  if (places.length > max) places = places.slice(places.length - max);
  return { places, index: places.length - 1 };
}

/** The place `dir` steps away that `valid` still accepts (a closed project or removed chat is skipped), with the index it sits at; null when none. */
export function stepTarget(h: ChatHistory, dir: -1 | 1, valid: (p: HistoryPlace) => boolean): { place: HistoryPlace; index: number } | null {
  for (let i = h.index + dir; i >= 0 && i < h.places.length; i += dir) {
    const place = h.places[i];
    if (place && valid(place)) return { place, index: i };
  }
  return null;
}

export const canStep = (h: ChatHistory, dir: -1 | 1, valid: (p: HistoryPlace) => boolean): boolean => stepTarget(h, dir, valid) !== null;

/** Moves to `index` (a position `stepTarget` returned) without recording it. */
export const moveTo = (h: ChatHistory, index: number): ChatHistory => (index === h.index ? h : { places: h.places, index });

/** A saved history (loose layout JSON) → a ChatHistory; anything malformed falls back to empty. */
export function historyFromSaved(raw: unknown, max: number = CHAT_HISTORY.max): ChatHistory {
  if (!raw || typeof raw !== 'object') return EMPTY_CHAT_HISTORY;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.places)) return EMPTY_CHAT_HISTORY;
  const places: HistoryPlace[] = [];
  const savedIndex = typeof r.index === 'number' && Number.isInteger(r.index) ? r.index : null;
  let keptBefore = 0;
  for (let i = 0; i < r.places.length; i++) {
    const p = r.places[i];
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    if (typeof o.projectId !== 'string' || o.projectId === '') continue;
    if (savedIndex !== null && i < savedIndex) keptBefore += 1;
    places.push({ projectId: o.projectId, sessionId: typeof o.sessionId === 'string' && o.sessionId !== '' ? o.sessionId : null });
  }
  const cut = places.slice(-max);
  if (cut.length === 0) return EMPTY_CHAT_HISTORY;
  const at = savedIndex !== null ? keptBefore - (places.length - cut.length) : cut.length - 1;
  return { places: cut, index: Math.min(Math.max(at, 0), cut.length - 1) };
}

/**
 * Can Back / Forward still open this place? The project must exist and not be archived; a chat must not be archived, removed or
 * open in another window. A chat of a project whose list has not loaded yet is given the benefit of the doubt.
 */
export function placeIsOpenable(s: Pick<IdxState, 'projects' | 'sessions' | 'sessionsLoad' | 'pendingArchive' | 'views' | 'windowId'>, p: HistoryPlace): boolean {
  if (isStartPlace(p)) return true;
  const project = s.projects[p.projectId];
  if (!project || project.archived) return false;
  if (p.sessionId === null) return true;
  const x = s.sessions[p.sessionId];
  if (!x) return s.sessionsLoad[p.projectId]?.status !== 'ready' && s.sessionsLoad[p.projectId]?.status !== 'error';
  return x.projectId === p.projectId && !x.archived && !s.pendingArchive[p.sessionId] && poppedSession(s, p.projectId, p.sessionId) === null;
}

/**
 * The place the window is at, or null when it is on a page that is not a chat (Settings, Projects, All chats) (the start screen is its own place).
 * A blank composer that gets its chat (or a click on another chat of the same project) replaces that blank place instead of
 * stacking on it: Back never lands on an empty composer you only passed through to send.
 */
export function currentPlace(s: Pick<IdxState, 'view' | 'activeProjectId' | 'activeSessionByProject'>): HistoryPlace | null {
  if (s.view !== 'chat') return null;
  if (!s.activeProjectId) return START_PLACE;
  return { projectId: s.activeProjectId, sessionId: s.activeSessionByProject[s.activeProjectId] ?? null };
}

export function recordPlace(h: ChatHistory, place: HistoryPlace, max: number = CHAT_HISTORY.max): ChatHistory {
  const at = h.places[h.index];
  if (at && at.sessionId === null && place.sessionId !== null && at.projectId === place.projectId) {
    return pushPlace({ places: h.places.slice(0, h.index), index: h.index - 1 }, place, max);
  }
  return pushPlace(h, place, max);
}
