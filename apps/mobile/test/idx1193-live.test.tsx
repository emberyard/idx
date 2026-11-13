import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppState, Linking } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import type { PairedHost } from '../src/hosts';
import { usePrs } from '../src/ship';
import { useApp } from '../src/store';

interface Live {
  conn: { start: () => void; stop: () => void; resume: () => Promise<string> };
  start: { mock: { calls: unknown[][] } };
  stop: { mock: { calls: unknown[][] } };
  resume: { mock: { calls: unknown[][] } };
  emitState: (s: string) => void;
  emitOnline: () => void;
  emitCompat: (n: unknown) => void;
  emit: (ev: string, payload: unknown) => void;
}

interface Bag {
  hosts: Promise<PairedHost[]>;
  homeN: number;
  labsN: number;
  live: Live | null;
  loadHome: (c: unknown) => Promise<void>;
  loadLabs: (c: unknown) => Promise<void>;
}

const bag: Bag = (globalThis as { __idx1193?: Bag }).__idx1193 ?? {
  hosts: Promise.resolve([]),
  homeN: 0,
  labsN: 0,
  live: null,
  loadHome: async () => undefined,
  loadLabs: async () => undefined,
};
(globalThis as { __idx1193?: Bag }).__idx1193 = bag;

jest.mock('../src/nav', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { PhoneNav: () => React.createElement(View, { testID: 'phone-nav' }) };
});

jest.mock('../src/hosts', () => ({
  loadHosts: () => (globalThis as unknown as { __idx1193: Bag }).__idx1193.hosts,
}));

jest.mock('../src/net', () => {
  const make = (): Live => {
    const stateL: Array<(s: string) => void> = [];
    const onlineL: Array<() => void> = [];
    const compatL: Array<(n: unknown) => void> = [];
    const events: Record<string, Array<(p: unknown) => void>> = {};
    const start = jest.fn();
    const stop = jest.fn();
    const resume = jest.fn(async () => 'kept');
    const live = {
      start, stop, resume,
      conn: {
        start, stop, resume,
        onState: (l: (s: string) => void) => { stateL.push(l); return () => undefined; },
        onCompat: (l: (n: unknown) => void) => { compatL.push(l); return () => undefined; },
        onOnline: (l: () => void) => { onlineL.push(l); return () => undefined; },
        on: (ev: string, h: (p: unknown) => void) => { (events[ev] ??= []).push(h); return () => undefined; },
      },
      emitState: (s: string) => { for (const l of [...stateL]) l(s); },
      emitOnline: () => { for (const l of [...onlineL]) l(); },
      emitCompat: (n: unknown) => { for (const l of [...compatL]) l(n); },
      emit: (ev: string, payload: unknown) => { for (const h of events[ev] ?? []) h(payload); },
    };
    return live as unknown as Live;
  };
  return {
    connect: () => {
      const live = make();
      (globalThis as unknown as { __idx1193: Bag }).__idx1193.live = live;
      return live.conn;
    },
    loadHome: (c: unknown) => (globalThis as unknown as { __idx1193: Bag }).__idx1193.loadHome(c),
    loadLabs: (c: unknown) => (globalThis as unknown as { __idx1193: Bag }).__idx1193.loadLabs(c),
  };
});

jest.mock('../src/theme', () => {
  const actual = jest.requireActual('../src/theme') as Record<string, unknown>;
  return { ...actual, loadThemeChoice: jest.fn(async () => undefined) };
});

jest.mock('expo-file-system', () => {
  class File {
    constructor(_dir: unknown, _name: string) { /* cache is unused while the socket is faked */ }
    get exists(): boolean { return false; }
    async write(): Promise<void> { /* no disk */ }
    async text(): Promise<string> { return ''; }
    delete(): void { /* already gone */ }
  }
  return { File, Paths: { cache: {} } };
});

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const actual = jest.requireActual('react-native-safe-area-context') as Record<string, unknown>;
  const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  return { ...actual, SafeAreaProvider: ({ children }: { children?: unknown }) => React.createElement(actual.SafeAreaProvider as never, { initialMetrics: metrics }, children) };
});

jest.mock('expo-camera', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { CameraView: (props: object) => React.createElement(View, props), useCameraPermissions: () => [{ granted: false }, jest.fn(async () => ({ granted: false }))] };
});

import { App } from '../src/App';

const host: PairedHost = { origin: 'https://studio.tail1.ts.net', deviceId: 'd', token: 'ab'.repeat(32), label: 'studio', pairedAt: 1 };
const listeners: Array<{ remove: ReturnType<typeof jest.fn> }> = [];

async function open(): Promise<Live> {
  await render(<App />);
  await screen.findByTestId('phone-nav');
  const live = bag.live;
  if (!live) throw new Error('socket was not opened');
  return live;
}

describe('the live socket on the phone', () => {
  jest.setTimeout(30_000);
  beforeEach(() => {
    bag.homeN = 0;
    bag.labsN = 0;
    bag.live = null;
    bag.hosts = Promise.resolve([host]);
    bag.loadHome = async () => { bag.homeN += 1; };
    bag.loadLabs = async () => { bag.labsN += 1; };
    listeners.length = 0;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, _cb) => {
      const remove = jest.fn();
      listeners.push({ remove });
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    jest.spyOn(Linking, 'addEventListener').mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<typeof Linking.addEventListener>);
    usePrs.setState({ byChat: {}, fixSentAt: {} });
    useApp.setState({
      hosts: [host], conn: 'connecting', compat: null, offlineSince: null, sessions: {}, projects: [], attention: [],
      route: { name: 'inbox' }, history: [], nativeChrome: false,
    });
  });
  afterEach(async () => { await cleanup(); jest.restoreAllMocks(); });

  it('keeps one offline stamp across reconnecting and clears it only when the Mac answers', async () => {
    const live = await open();
    await act(async () => { live.emitState('offline'); });
    const stamp = useApp.getState().offlineSince;
    expect(typeof stamp).toBe('number');
    await act(async () => { live.emitState('connecting'); });
    expect(useApp.getState().offlineSince).toBe(stamp);
    expect(useApp.getState().conn).toBe('connecting');
    await act(async () => { live.emitState('online'); });
    expect(useApp.getState().offlineSince).toBeNull();
    await act(async () => { live.emitState('offline'); });
    const again = useApp.getState().offlineSince;
    expect(typeof again).toBe('number');
    expect(again).toBeGreaterThanOrEqual(stamp!);
  });

  it('checks the socket when the app comes to the front, and unmount stops it and drops the listener', async () => {
    const subs: Array<(st: string) => void> = [];
    (AppState.addEventListener as unknown as { mockImplementation: (fn: unknown) => void }).mockImplementation((_type: string, cb: (st: string) => void) => {
      subs.push(cb);
      const remove = jest.fn();
      listeners.push({ remove });
      return { remove };
    });
    const live = await open();
    expect(live.start.mock.calls.length).toBe(1);
    await act(async () => { for (const cb of subs) cb('active'); });
    expect(live.resume.mock.calls.length).toBeGreaterThan(0);
    await cleanup();
    expect(live.stop.mock.calls.length).toBe(1);
    expect(listeners.every((l) => l.remove.mock.calls.length === 1)).toBe(true);
  });

  it('reloads home when the socket is up, ignores a status for an unknown chat, and applies project, attention and pull-request pushes', async () => {
    const live = await open();
    useApp.setState({ sessions: { s: { id: 's', projectId: 'p', kind: 'claude', title: 'Chat', status: 'idle', archived: false, lastEventAt: 1 } as never } });
    await act(async () => { live.emitOnline(); });
    expect(bag.homeN).toBe(1);
    expect(bag.labsN).toBe(1);
    await act(async () => { live.emit('session.event', { sessionId: 'missing', event: { type: 'status', status: 'working' } }); });
    expect(useApp.getState().sessions.missing).toBeUndefined();
    expect(useApp.getState().sessions.s?.status).toBe('idle');
    await act(async () => { live.emit('session.event', { sessionId: 's', event: { type: 'status', status: 'error' } }); });
    expect(useApp.getState().sessions.s?.status).toBe('error');
    await act(async () => { live.emit('project.changed', { project: { id: 'crop', name: 'Crop' } }); });
    expect(useApp.getState().projects.map((p) => p.id)).toEqual(['crop']);
    await act(async () => { live.emit('project.removed', { id: 'crop' }); });
    expect(useApp.getState().projects).toEqual([]);
    await act(async () => { live.emit('attention.changed', { items: [{ sessionId: 's', projectId: 'p', kind: 'done', since: 4 }] }); });
    expect(useApp.getState().attention).toEqual([{ sessionId: 's', projectId: 'p', kind: 'done', since: 4 }]);
    await act(async () => { live.emit('pr', { sessionId: 's', pr: { number: 7 }, checks: [], unavailable: undefined }); });
    expect(usePrs.getState().byChat.s).toMatchObject({ loaded: true, pr: { number: 7 } });
  });

  it('lets a too-old Mac be read, blocks a too-old app, and Try again drops the wall and opens a new socket', async () => {
    const live = await open();
    await act(async () => { live.emitCompat({ verdict: 'mac-too-old', hostVersion: '0.1.0' }); });
    expect(screen.getByTestId('screen-update-needed')).toBeTruthy();
    expect(screen.getByTestId('update-readonly')).toBeTruthy();
    expect(screen.getByTestId('update-retry')).toBeTruthy();
    const starts = live.start.mock.calls.length;
    await fireEvent.press(screen.getByTestId('update-retry'));
    expect(useApp.getState().compat).toBeNull();
    expect(live.stop.mock.calls.length).toBe(1);
    expect(live.start.mock.calls.length).toBe(starts + 1);
    expect(screen.getByTestId('phone-nav')).toBeTruthy();
    await act(async () => { live.emitCompat({ verdict: 'mac-too-old', hostVersion: '0.1.0' }); });
    await fireEvent.press(screen.getByTestId('update-readonly'));
    expect(screen.getByTestId('phone-nav')).toBeTruthy();
    await act(async () => { live.emitCompat({ verdict: 'app-too-old', hostVersion: '0.1.60' }); });
    expect(screen.getByTestId('screen-update-needed')).toBeTruthy();
    expect(screen.queryByTestId('update-readonly')).toBeNull();
    expect(screen.queryByTestId('update-retry')).toBeNull();
    expect(screen.getByTestId('update-testflight')).toBeTruthy();
  });
});
