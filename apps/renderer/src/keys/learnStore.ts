import { SHORTCUT_LEARNING } from '#config';
import { create } from 'zustand';
import { type LearnState, sanitizeLearn } from './hintEngine';

function load(): LearnState {
  try { return sanitizeLearn(JSON.parse(localStorage.getItem(SHORTCUT_LEARNING.hints.stateKey) ?? '{}')); } catch { return sanitizeLearn({}); }
}

/** ticket 183: what the user has clicked, typed and learned, per shortcut. Local to this Mac (localStorage); nothing is sent anywhere. */
export const useLearn = create<{ state: LearnState; set(next: LearnState): void }>((set) => ({
  state: load(),
  set(next) {
    try { localStorage.setItem(SHORTCUT_LEARNING.hints.stateKey, JSON.stringify(next)); } catch { /* storage unavailable: kept for this run only */ }
    set({ state: next });
  },
}));
