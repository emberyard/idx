import type { HostClient } from '../host/rpc';
import { DEFAULT_SIZES } from '../shell/layout';
import { modeForProject } from './modes';
import { preferredModel } from '../composer/modelPrefs';
import { profileForProject, sortProfiles } from './profiles';
import { createSessionEventQueue } from './eventQueue';
import { applyProjectChanged, applySessionEvents, applyWindowChanged } from './reduce';
import { failed, type IdxStore, LOADING, READY } from './store';

export async function loadSessions(client: HostClient, store: IdxStore, projectId: string): Promise<void> {
  const set = store.setState;
  set((s) => ({ sessionsLoad: { ...s.sessionsLoad, [projectId]: LOADING } }));
  try {
    const list = await client.call('session.list', { projectId });
    set((s) => ({
      sessions: { ...s.sessions, ...Object.fromEntries(list.map((x) => [x.id, x])) },
      sessionsLoad: { ...s.sessionsLoad, [projectId]: READY },
    }));
  } catch (e) {
    set((s) => ({ sessionsLoad: { ...s.sessionsLoad, [projectId]: failed(e) } }));
  }
}

export async function loadMessages(client: HostClient, store: IdxStore, sessionId: string): Promise<void> {
  const set = store.setState;
  set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: LOADING } }));
  try {
    const { messages, pendingPermissions } = await client.call('session.messages', { sessionId });
    set((s) => ({
      messages: { ...s.messages, [sessionId]: messages },
      permissions: { ...s.permissions, [sessionId]: pendingPermissions.filter((p) => !p.resolvedAs) },
      messagesLoad: { ...s.messagesLoad, [sessionId]: READY },
    }));
  } catch (e) {
    set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: failed(e) } }));
  }
}

export async function hydrate(client: HostClient, store: IdxStore): Promise<() => void> {
  const { setState: set, getState: get } = store;
  // Streaming deltas are applied once per frame; every other event applies at once, in order.
  const events = createSessionEventQueue((batch) => set(applySessionEvents(get(), batch)));
  const offs = [
    () => events.dispose(),
    client.onStatus((connection) => set({ connection })),
    client.on('session.event', (ev) => events.push(ev)),
    client.on('attention.changed', ({ items }) => set({ attention: items })),
    client.on('project.changed', ({ project }) => set(applyProjectChanged(get(), project))),
    client.on('window.changed', ({ window }) => {
      set(applyWindowChanged(get(), window));
      for (const id of get().windowProjectIds) if (!get().sessionsLoad[id]) void loadSessions(client, store, id);
    }),
  ];
  set({ boot: LOADING });
  try {
    const [projects, windows, attention, rawProfiles] = await Promise.all([
      client.call('project.list', {}),
      client.call('window.list', {}),
      client.call('attention.list', {}),
      client.call('profile.list', {}),
    ]);
    const profiles = sortProfiles(rawProfiles);
    const me = windows.find((w) => w.id === get().windowId);
    const recent = projects.filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    // project.list omits archived projects (e.g. sandboxes the host's idle cleanup archived): drop them from the strip.
    const known = new Set(projects.map((p) => p.id));
    const windowProjectIds = me ? me.projectIds.filter((id) => known.has(id)) : recent[0] ? [recent[0].id] : [];
    const activeProjectId = me?.activeProjectId && known.has(me.activeProjectId) ? me.activeProjectId : windowProjectIds[0] ?? null;
    set({
      projects: Object.fromEntries(projects.map((p) => [p.id, p])),
      attention,
      profiles,
      windowProjectIds,
      activeProjectId,
      ...(me?.layout?.rightPanel ? { sidebarOpen: me.layout.sidebarOpen, rightPanel: me.layout.rightPanel, sizes: me.layout.sizes ?? DEFAULT_SIZES } : {}),
      draft: { ...get().draft, profileId: profileForProject(profiles, activeProjectId), mode: modeForProject(activeProjectId), model: preferredModel(activeProjectId) },
      connection: 'open',
    });
    await Promise.all(windowProjectIds.map((id) => loadSessions(client, store, id)));
    set({ boot: READY });
  } catch (e) {
    set({ boot: failed(e) });
  }
  return () => offs.forEach((off) => off());
}

/** Quiet re-sync after a reconnect: same data as boot, without touching `boot`. Failures are left to the next event. */
export async function refresh(client: HostClient, store: IdxStore): Promise<void> {
  const { setState: set, getState: get } = store;
  try {
    const [projects, attention, profiles] = await Promise.all([
      client.call('project.list', {}),
      client.call('attention.list', {}),
      client.call('profile.list', {}),
    ]);
    set({ projects: Object.fromEntries(projects.map((p) => [p.id, p])), attention, profiles: sortProfiles(profiles) });
    await Promise.all(get().windowProjectIds.map((id) => loadSessions(client, store, id)));
    const s = get();
    const active = s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] : null;
    if (active) await loadMessages(client, store, active);
  } catch {
    // The connection dropped again; the next reconnect retries.
  }
}
