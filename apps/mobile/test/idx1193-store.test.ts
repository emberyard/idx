import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Session } from '@idx/protocol/schemas';
import type { PairedHost } from '../src/hosts';

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(_dir: unknown, name: string) { this.uri = String(name); }
    get exists(): boolean { return mockFiles.has(this.uri); }
    async write(text: string): Promise<void> { mockFiles.set(this.uri, text); }
    async text(): Promise<string> { return mockFiles.get(this.uri) ?? ''; }
    delete(): void { mockFiles.delete(this.uri); }
  }
  return { File, Paths: { cache: {} } };
});

const mockSecure = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async (key: string) => mockSecure.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockSecure.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockSecure.delete(key); }),
}));

import { restoreLists, unpairMac } from '../src/cache';
import { addHost } from '../src/hosts';
import { back, go, goTab, onProject, onProjectRemoved, resetData, setHome, setNavDrivers, useApp } from '../src/store';

const origin = 'https://a.ts.net';
const listName = 'idx-lists-https-a-ts-net.json';
const host = (token = 'ab'.repeat(32)): PairedHost => ({ origin, deviceId: 'd', token, label: 'a.ts.net:8443', pairedAt: 1 });
const session = (id = 's'): Session => ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1 } as Session);

describe('store navigation, home rows, and forgetting a Mac', () => {
  beforeEach(() => {
    mockFiles.clear();
    mockSecure.clear();
    setNavDrivers({ go: null, back: null });
    resetData();
    useApp.setState({ hosts: null, conn: 'connecting', nativeChrome: false });
  });
  afterEach(() => { setNavDrivers({ go: null, back: null }); });

  it('pushes a screen, returns to it, and a registered driver owns the move', () => {
    go({ name: 'chat', id: 's' });
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 's' });
    expect(useApp.getState().history).toEqual([{ route: { name: 'inbox' }, tab: 'inbox' }]);
    go({ name: 'settings' });
    back();
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 's' });
    back();
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
    expect(useApp.getState().tab).toBe('inbox');
    back();
    expect(useApp.getState().history).toEqual([]);
    go({ name: 'usage' });
    goTab('projects');
    expect(useApp.getState()).toMatchObject({ tab: 'projects', route: { name: 'inbox' }, history: [] });
    let driven = 0;
    setNavDrivers({ go: () => { driven += 1; return true; }, back: () => { driven += 1; return true; } });
    go({ name: 'results' });
    back();
    expect(driven).toBe(2);
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
  });

  it('replaces a project in place, prepends a new one, and drops a removed one', () => {
    const first = { id: 'p', name: 'Crop' };
    const second = { id: 'q', name: 'Yard' };
    setHome({ projects: [first as never], attention: [], profiles: [], snoozes: [], sessions: [session()] }, 42);
    expect(useApp.getState().homeLoaded).toBe(true);
    expect(useApp.getState().homeAt).toBe(42);
    expect(useApp.getState().sessions.s?.title).toBe('s');
    onProject({ ...first, name: 'Crop helper' } as never);
    onProject(second as never);
    expect(useApp.getState().projects.map((p) => p.name)).toEqual(['Yard', 'Crop helper']);
    onProjectRemoved('q');
    expect(useApp.getState().projects.map((p) => p.id)).toEqual(['p']);
    onProjectRemoved('missing');
    expect(useApp.getState().projects).toHaveLength(1);
  });

  it('forgetting the Mac clears the inbox filter and the last-seen stamp, and leaves the phone chrome and the host list for the caller', () => {
    useApp.setState({
      hosts: [host()], conn: 'offline', nativeChrome: true, inboxQuery: 'crop', offlineSince: 90,
      projects: [{ id: 'p', name: 'Crop' } as never], route: { name: 'chat', id: 's' }, history: [{ route: { name: 'inbox' }, tab: 'inbox' }],
      homeLoaded: true, labs: [{ id: 'phone.chat-v2', state: 'on', projects: [] }], waiting: { s: { id: 'perm' } as never },
    });
    resetData();
    const s = useApp.getState();
    expect(s.inboxQuery).toBe('');
    expect(s.offlineSince).toBeNull();
    expect(s.hosts).toEqual([host()]);
    expect(s.conn).toBe('offline');
    expect(s.nativeChrome).toBe(true);
    expect(s.projects).toEqual([]);
    expect(s.route).toEqual({ name: 'inbox' });
    expect(s.history).toEqual([]);
    expect(s.homeLoaded).toBe(false);
    expect(s.labs).toBeNull();
    expect(s.waiting).toEqual({});
  });

  it('refuses a saved list with the wrong version, origin, or shape, and will not cover a list the Mac already sent', async () => {
    const good = { v: 1, origin, at: 50, v2: true, labs: [], projects: [{ id: 'p', name: 'Saved' }], attention: [], profiles: [], snoozes: [], sessions: [session('saved')] };
    mockFiles.set(listName, '{');
    expect(await restoreLists(origin)).toBe(false);
    for (const bad of [
      { ...good, v: 2 },
      { ...good, origin: 'https://other.ts.net' },
      { ...good, at: 'noon' },
      { ...good, sessions: { saved: true } },
      { ...good, projects: null },
    ]) {
      mockFiles.set(listName, JSON.stringify(bad));
      expect(await restoreLists(origin)).toBe(false);
    }
    expect(useApp.getState().homeLoaded).toBe(false);
    mockFiles.set(listName, JSON.stringify(good));
    expect(await restoreLists(origin)).toBe(true);
    expect(useApp.getState().sessions.saved?.title).toBe('saved');
    expect(useApp.getState().homeAt).toBe(50);
    expect(useApp.getState().v2).toBe(true);
    useApp.setState({ projects: [{ id: 'live', name: 'Live' } as never] });
    mockFiles.set(listName, JSON.stringify({ ...good, projects: [{ id: 'stale', name: 'Stale' }] }));
    expect(await restoreLists(origin)).toBe(false);
    expect(useApp.getState().projects.map((p) => p.id)).toEqual(['live']);
  });

  it('Forget this Mac drops the key, the saved lists, and the screen, then says unpaired when it was the only Mac', async () => {
    const saved = await addHost(host());
    useApp.setState({ hosts: saved, conn: 'online', inboxQuery: 'crop', offlineSince: 12, nativeChrome: true, projects: [{ id: 'p', name: 'Crop' } as never] });
    mockFiles.set(listName, '{"v":1}');
    await unpairMac(origin);
    const s = useApp.getState();
    expect(s.hosts).toEqual([]);
    expect(s.conn).toBe('unpaired');
    expect(s.inboxQuery).toBe('');
    expect(s.offlineSince).toBeNull();
    expect(s.nativeChrome).toBe(true);
    expect(s.projects).toEqual([]);
    expect(mockFiles.has(listName)).toBe(false);
    expect(mockSecure.size).toBe(0);
  });
});
