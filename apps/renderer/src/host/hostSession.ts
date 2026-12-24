import { create } from 'zustand';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { LOADING, type IdxState, type IdxStore } from '../store/store';
import type { HostClient } from './rpc';

/** Which machine this window is showing. The dialog and the top-bar chip read it. */
export const useHostUi = create<{
  label: string;
  remote: boolean;
  hostId: string | null;
  open: boolean;
  cloneOpen: boolean;
  setOpen: (open: boolean) => void;
  setCloneOpen: (open: boolean) => void;
  apply: (next: { label: string; remote: boolean; hostId: string | null }) => void;
}>((set) => ({
  label: REMOTE_HOST.copy.thisMac,
  remote: false,
  hostId: null,
  open: false,
  cloneOpen: false,
  setOpen: (open) => set({ open }),
  setCloneOpen: (cloneOpen) => set({ cloneOpen }),
  apply: (next) => set(next),
}));

/** The host this window should stay on when the local process restarts. Null means this Mac. */
let stick: string | null = null;
export function stickTo(hostId: string | null): void { stick = hostId; }
export function stuckHost(): string | null { return stick; }

let clientGet: (() => HostClient) | null = null;
export function bindHostClient(get: () => HostClient): void { clientGet = get; }
export function hostClient(): HostClient | null { return clientGet ? clientGet() : null; }

const listeners = new Set<() => void>();
export function onHostSwitch(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function notifyHostSwitch(): void {
  for (const fn of listeners) fn();
}

/** Drop everything that belonged to the previous machine, then hydrate again. Unsent messages stay: they are the person's words (ticket 1925). */
export function forgetHost(store: IdxStore): void {
  const next: Partial<IdxState> = {
    projects: {},
    sessions: {},
    sessionsLoad: {},
    messages: {},
    messagesLoad: {},
    history: {},
    permissions: {},
    activity: {},
    liveUsage: {},
    live: {},
    sending: {},
    columns: {},
    activeSessionByProject: {},
    windowProjectIds: [],
    activeProjectId: null,
    attention: [],
    profiles: [],
    views: {},
    terminals: {},
    queued: {},
    view: 'home',
    boot: LOADING,
    connection: 'connecting',
  };
  store.setState(next);
}

export function endpointOf(h: { port: number; token: string | null; address?: string }): { port: number; token: string | null; address?: string } {
  const address = h.address && h.address !== '127.0.0.1' && h.address !== 'localhost' ? h.address : undefined;
  return address ? { port: h.port, token: h.token, address } : { port: h.port, token: h.token };
}
