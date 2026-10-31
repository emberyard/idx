import { create } from 'zustand';
import { applySessionEvent, emptyCore, type ConnState, type CoreState } from '@idx/phone-core';
import type { Message, Permission, Project, Session, SessionEvent } from '@idx/protocol/schemas';
import type { PairedHost } from './hosts';

export type Route =
  | { name: 'inbox' }
  | { name: 'chat'; id: string }
  | { name: 'new-chat' }
  | { name: 'results' };

export interface AppState extends CoreState {
  /** `null` while the Keychain is read; `[]` = not paired (the pairing screen). */
  hosts: PairedHost[] | null;
  conn: ConnState;
  route: Route;
  /** When the socket last went down (the "Mac unreachable since" line). */
  offlineSince: number | null;
  /** IDX-743: the Mac's lists arrived at least once (the Inbox shows Loading until then, not an empty list). */
  homeLoaded: boolean;
  /** IDX-746 P6: the Mac's Labs rows (read-only `labs.get`); null until read, and null again when it could not be (every switch reads Off). */
  labs: Array<{ id: string; state: string; projects: string[] }> | null;
}

export const useApp = create<AppState>(() => ({ ...emptyCore(), hosts: null, conn: 'connecting', route: { name: 'inbox' }, offlineSince: null, homeLoaded: false, labs: null }));

export const go = (route: Route): void => useApp.setState({ route });

export function setHome(d: Pick<CoreState, 'projects' | 'attention' | 'profiles' | 'snoozes'> & { sessions: Session[] }): void {
  useApp.setState({ projects: d.projects, attention: d.attention, profiles: d.profiles, snoozes: d.snoozes, sessions: Object.fromEntries(d.sessions.map((x) => [x.id, x])), homeLoaded: true });
}

export function setChat(id: string, messages: Message[], pending: Permission[]): void {
  useApp.setState((s) => ({ chats: { ...s.chats, [id]: { messages, pending: pending.filter((p) => !p.resolvedAs), streaming: {}, loaded: true } } }));
}

export const onSessionEvent = (sessionId: string, e: SessionEvent): void => useApp.setState((s) => applySessionEvent(s, sessionId, e));
export const upsertSession = (x: Session): void => useApp.setState((s) => ({ sessions: { ...s.sessions, [x.id]: x } }));
export const onProject = (p: Project): void => useApp.setState((s) => {
  const i = s.projects.findIndex((x) => x.id === p.id);
  return { projects: i >= 0 ? s.projects.map((x) => (x.id === p.id ? p : x)) : [p, ...s.projects] };
});
export const onProjectRemoved = (id: string): void => useApp.setState((s) => ({ projects: s.projects.filter((p) => p.id !== id) }));

/** Forget everything the last Mac sent (after Forget this Mac or a removed phone). */
export const resetData = (): void => useApp.setState({ ...emptyCore(), route: { name: 'inbox' }, homeLoaded: false, labs: null });
