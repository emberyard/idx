import { HOST_WINDOW } from '#config';
import { useEffect } from 'react';
import { useIdxStore } from '../store/context';
import { projectLabel, sessionLabel } from '../store/selectors';

export interface LastKnownChat { id: string; title: string; project: string }

/** The chats this window last saw while connected: names only, newest first. Empty when there is nothing (or storage is unreadable). */
export function readLastKnownChats(): LastKnownChat[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(HOST_WINDOW.lastKnown.storageKey) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((r): r is LastKnownChat => !!r && typeof r.id === 'string' && typeof r.title === 'string' && typeof r.project === 'string').slice(0, HOST_WINDOW.lastKnown.max);
  } catch { return []; }
}

/** Keeps the snapshot current while the window is connected (debounced). A window that never reached the service keeps what the last one saved. */
export function useLastKnownChatsSnapshot(): void {
  const store = useIdxStore();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = (): void => {
      const s = store.getState();
      if (s.boot.status !== 'ready') return;
      const chats = Object.values(s.sessions)
        .filter((x) => !x.archived)
        .sort((a, b) => b.lastEventAt - a.lastEventAt)
        .slice(0, HOST_WINDOW.lastKnown.max)
        .map((x): LastKnownChat => ({ id: x.id, title: sessionLabel(x), project: s.projects[x.projectId] ? projectLabel(s.projects[x.projectId]!) : '' }));
      try { localStorage.setItem(HOST_WINDOW.lastKnown.storageKey, JSON.stringify(chats)); } catch { /* storage full or blocked: the list is a nicety */ }
    };
    const off = store.subscribe(() => { clearTimeout(timer); timer = setTimeout(save, HOST_WINDOW.lastKnown.saveDebounceMs); });
    return () => { off(); clearTimeout(timer); };
  }, [store]);
}
