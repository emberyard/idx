import type { IdxState, IdxStore } from './store';

/**
 * ticket 2035: a chat read beside the Inbox list. The page stays where it is: no project is opened, no chat of a project moves to the front and no
 * column changes. The parts of a chat (thread, card, message box) ask the store which chat is in front; inside the reader they are told this one.
 */
export interface Reading { projectId: string; sessionId: string }

/** The chat a window's reader shows now, for what listens on the window and not inside the reader (the keys and the menu bar). */
const open = new WeakMap<IdxStore, Reading>();
export function noteReading(store: IdxStore, r: Reading): () => void {
  open.set(store, r);
  return () => { if (open.get(store) === r) open.delete(store); };
}
export const readingNow = (store: IdxStore): Reading | undefined => open.get(store);

const fronts = new WeakMap<IdxState['activeSessionByProject'], Map<string, IdxState['activeSessionByProject']>>();
/** One object per source and chat, so a selector that returns it does not see a change on every store change. */
function frontOf(from: IdxState['activeSessionByProject'], r: Reading): IdxState['activeSessionByProject'] {
  const by = fronts.get(from) ?? new Map<string, IdxState['activeSessionByProject']>();
  if (!fronts.has(from)) fronts.set(from, by);
  const had = by.get(r.sessionId);
  if (had) return had;
  const made = { ...from, [r.projectId]: r.sessionId };
  by.set(r.sessionId, made);
  return made;
}

/** The state as the chat being read sees it: itself in front, of its own project. `focusBase`: requests for the message box made before it opened are not its own. */
export function readingState(s: IdxState, r: Reading, focusBase = 0): IdxState {
  return { ...s, view: 'chat', activeProjectId: r.projectId, activeSessionByProject: frontOf(s.activeSessionByProject, r), composerFocus: Math.max(0, s.composerFocus - focusBase) };
}

/** The store of a reader: reads say its chat is in front; writes go to the one real store as they are. */
export function readingStore(store: IdxStore, r: Reading): IdxStore {
  const base = store.getState().composerFocus;
  const seen = new WeakMap<IdxState, IdxState>();
  const see = (s: IdxState): IdxState => { const had = seen.get(s); if (had) return had; const made = readingState(s, r, base); seen.set(s, made); return made; };
  return {
    ...store,
    getState: () => see(store.getState()),
    getInitialState: () => see(store.getInitialState()),
    subscribe: (listener) => store.subscribe((s, was) => listener(see(s), see(was))),
  };
}
