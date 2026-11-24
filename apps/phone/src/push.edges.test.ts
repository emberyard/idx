import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { keyBytes, listenForAlertTaps, registerServiceWorker, setBadge, subscribePush, unsubscribePush } from './alerts';
import { HELLO_MESSAGE, OPEN_MESSAGE, PENDING_TAP_MS } from './sw-logic';

type Handler = (event: unknown) => void;
const swHandlers = new Map<string, Handler>();

beforeAll(async () => {
  const original = window.addEventListener.bind(window);
  window.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    if (['install', 'activate', 'push', 'notificationclick', 'message'].includes(type) && !swHandlers.has(type) && typeof fn === 'function') swHandlers.set(type, fn as Handler);
    return original(type, fn, options);
  }) as typeof window.addEventListener;
  // A literal import would typecheck the worker inside the page program, which has no worker types.
  const swEntry = './sw.ts';
  await import(/* @vite-ignore */ swEntry);
  window.addEventListener = original as typeof window.addEventListener;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function define(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
}

describe('page side of push', () => {
  it('registers the worker only in a secure context, and a rejected register does not throw', async () => {
    const register = vi.fn(async () => undefined);
    define(navigator, 'serviceWorker', { register, addEventListener() {}, removeEventListener() {}, ready: Promise.resolve({ active: null }) } as unknown as ServiceWorkerContainer);
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false });
    await registerServiceWorker();
    expect(register).not.toHaveBeenCalled();
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => true });
    register.mockRejectedValueOnce(new Error('no'));
    await expect(registerServiceWorker()).resolves.toBeUndefined();
    await registerServiceWorker();
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    Reflect.deleteProperty(navigator, 'serviceWorker');
    await expect(registerServiceWorker()).resolves.toBeUndefined();
  });

  it('replaces a subscription made with another key and keeps one that matches', async () => {
    const key = Buffer.from(Uint8Array.from([1, 2, 3, 4])).toString('base64url');
    const bytes = keyBytes(key);
    const subscribe = vi.fn(async () => ({ toJSON: () => ({ endpoint: 'https://push.example/new' }) }));
    const matching = { endpoint: 'https://push.example/same' };
    const unsubscribe = vi.fn(async () => true);
    let current: { options: { applicationServerKey: ArrayBuffer | null }; unsubscribe: () => Promise<boolean>; toJSON: () => { endpoint: string } } | null = {
      options: { applicationServerKey: Uint8Array.from([9, 9, 9, 9]).buffer },
      unsubscribe,
      toJSON: () => ({ endpoint: 'https://push.example/old' }),
    };
    subscribe.mockImplementation(async () => {
      current = { options: { applicationServerKey: bytes.buffer as ArrayBuffer }, unsubscribe, toJSON: () => matching };
      return current;
    });
    const pushManager = {
      getSubscription: async () => current,
      subscribe,
    };
    define(navigator, 'serviceWorker', { ready: Promise.resolve({ pushManager }) } as unknown as ServiceWorkerContainer);
    define(window, 'Notification', { requestPermission: async () => 'denied', permission: 'denied' } as unknown as typeof Notification);
    await expect(subscribePush(key)).rejects.toThrow('denied');
    expect(subscribe).not.toHaveBeenCalled();

    define(window, 'Notification', { requestPermission: async () => 'granted', permission: 'granted' } as unknown as typeof Notification);
    const replaced = await subscribePush(key);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) });
    expect(replaced).toEqual(matching);
    subscribe.mockClear();
    unsubscribe.mockClear();
    const kept = await subscribePush(key);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(kept).toEqual(matching);
  });

  it('unsubscribe is a no-op without a worker or a subscription', async () => {
    const saved = navigator.serviceWorker;
    Reflect.deleteProperty(navigator, 'serviceWorker');
    await expect(unsubscribePush()).resolves.toBeUndefined();
    const unsubscribe = vi.fn(async () => true);
    define(navigator, 'serviceWorker', {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => null } }),
    } as unknown as ServiceWorkerContainer);
    await unsubscribePush();
    define(navigator, 'serviceWorker', {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }),
    } as unknown as ServiceWorkerContainer);
    await unsubscribePush();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    if (saved) define(navigator, 'serviceWorker', saved);
  });

  it('sets the icon number, clears it at zero, and swallows a badge rejection', async () => {
    const setAppBadge = vi.fn(async () => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    define(navigator, 'setAppBadge', setAppBadge);
    define(navigator, 'clearAppBadge', clearAppBadge);
    setBadge(3);
    setBadge(0);
    setBadge(-1);
    await Promise.resolve();
    expect(setAppBadge).toHaveBeenCalledTimes(1);
    expect(setAppBadge).toHaveBeenCalledWith(3);
    expect(clearAppBadge).toHaveBeenCalledTimes(2);
    setAppBadge.mockRejectedValueOnce(new Error('no badge'));
    expect(() => setBadge(1)).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });

  it('follows an open message, ignores anything else, and stops after cleanup', async () => {
    const go = vi.fn();
    Reflect.deleteProperty(navigator, 'serviceWorker');
    expect(listenForAlertTaps(go)).toEqual(expect.any(Function));
    const postMessage = vi.fn();
    const listeners = new Set<(event: MessageEvent) => void>();
    define(navigator, 'serviceWorker', {
      addEventListener: (_type: string, fn: (event: MessageEvent) => void) => { listeners.add(fn); },
      removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => { listeners.delete(fn); },
      ready: Promise.resolve({ active: { postMessage } }),
    } as unknown as ServiceWorkerContainer);
    const off = listenForAlertTaps(go);
    await Promise.resolve();
    expect(postMessage).toHaveBeenCalledWith({ type: HELLO_MESSAGE });
    const emit = (data: unknown) => { for (const fn of listeners) fn({ data } as MessageEvent); };
    emit({ type: OPEN_MESSAGE, url: '/#/c/abc' });
    emit({ type: 'nope', url: '/#/c/abc' });
    emit({ type: OPEN_MESSAGE, url: '/' });
    expect(go.mock.calls.map((c) => c[0])).toEqual(['#/c/abc', '#/']);
    off();
    emit({ type: OPEN_MESSAGE, url: '/#/c/zzz' });
    expect(go).toHaveBeenCalledTimes(2);
  });

  it('a hello that cannot be delivered does not throw', async () => {
    define(navigator, 'serviceWorker', {
      addEventListener() {},
      removeEventListener() {},
      ready: Promise.reject(new Error('no worker')),
    } as unknown as ServiceWorkerContainer);
    const off = listenForAlertTaps(() => undefined);
    await Promise.resolve();
    expect(() => off()).not.toThrow();
  });
});

describe('service worker events', () => {
  function arm(over: { matchAll?: () => Promise<unknown[]>; setAppBadge?: () => Promise<void> } = {}) {
    const showNotification = vi.fn(async () => undefined);
    const claim = vi.fn(async () => undefined);
    const openWindow = vi.fn(async () => null);
    const matchAll = vi.fn(over.matchAll ?? (async () => []));
    const setAppBadge = vi.fn(over.setAppBadge ?? (async () => undefined));
    const clearAppBadge = vi.fn(async () => undefined);
    define(window, 'skipWaiting', vi.fn());
    define(window, 'clients', { claim, matchAll, openWindow });
    define(window, 'registration', { showNotification });
    define(navigator, 'setAppBadge', setAppBadge);
    define(navigator, 'clearAppBadge', clearAppBadge);
    return { showNotification, claim, openWindow, matchAll, setAppBadge, clearAppBadge };
  }

  it('installs immediately and claims clients on activate', () => {
    const api = arm();
    swHandlers.get('install')?.(undefined);
    expect((window as unknown as { skipWaiting: ReturnType<typeof vi.fn> }).skipWaiting).toHaveBeenCalled();
    const waitUntil = vi.fn();
    swHandlers.get('activate')?.({ waitUntil });
    expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));
    return api.claim();
  });

  it('a push that is not JSON still shows a notification, and a zero badge clears', async () => {
    const api = arm();
    const waitUntil = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('push')?.({ data: { json() { throw new Error('bad'); } }, waitUntil });
    await waitUntil.mock.results[0]!.value;
    expect(api.showNotification).toHaveBeenCalledWith(window.location.host, expect.objectContaining({ tag: 'idx', data: { url: '/' } }));
    expect(api.clearAppBadge).toHaveBeenCalled();
    api.showNotification.mockClear();
    const again = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('push')?.({ data: { json: () => ({ title: 'Hi', body: 'Done', url: '/#/c/s1', tag: 't', badge: 2 }) }, waitUntil: again });
    await again.mock.results[0]!.value;
    expect(api.setAppBadge).toHaveBeenCalledWith(2);
    api.setAppBadge.mockRejectedValueOnce(new Error('no'));
    const third = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('push')?.({ data: { json: () => ({ badge: 4 }) }, waitUntil: third });
    await expect(third.mock.results[0]!.value).resolves.toEqual([undefined, undefined]);
  });

  it('a tap on an open app does not stay pending, and a new window does until hello', async () => {
    const win = { focus: vi.fn(async () => undefined), postMessage: vi.fn() };
    const api = arm({ matchAll: async () => [win] });
    const waitUntil = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('notificationclick')?.({ notification: { close: vi.fn(), data: { url: '/#/c/chat-1' } }, waitUntil });
    await waitUntil.mock.results[0]!.value;
    expect(win.postMessage).toHaveBeenCalledWith({ type: OPEN_MESSAGE, url: '/#/c/chat-1' });
    const source = { postMessage: vi.fn() };
    swHandlers.get('message')?.({ data: { type: HELLO_MESSAGE }, source });
    expect(source.postMessage).not.toHaveBeenCalled();

    api.matchAll.mockResolvedValue([]);
    const opened = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('notificationclick')?.({ notification: { close: vi.fn(), data: { url: '/#/c/chat-2' } }, waitUntil: opened });
    await opened.mock.results[0]!.value;
    expect(api.openWindow).toHaveBeenCalledWith('/#/c/chat-2');
    const hello = { postMessage: vi.fn() };
    swHandlers.get('message')?.({ data: { type: HELLO_MESSAGE }, source: hello });
    expect(hello.postMessage).toHaveBeenCalledWith({ type: OPEN_MESSAGE, url: '/#/c/chat-2' });
    hello.postMessage.mockClear();
    swHandlers.get('message')?.({ data: { type: HELLO_MESSAGE }, source: hello });
    expect(hello.postMessage).not.toHaveBeenCalled();
  });

  it('a hello with no source, or one that arrives after 30s, drops the tap', async () => {
    vi.useFakeTimers();
    const api = arm();
    const waitUntil = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('notificationclick')?.({ notification: { close: vi.fn(), data: { url: '/#/c/late' } }, waitUntil });
    await vi.runAllTicks?.();
    await waitUntil.mock.results[0]!.value;
    swHandlers.get('message')?.({ data: { type: HELLO_MESSAGE }, source: null });
    const late = { postMessage: vi.fn() };
    swHandlers.get('message')?.({ data: { type: HELLO_MESSAGE }, source: late });
    expect(late.postMessage).not.toHaveBeenCalled();

    const again = vi.fn((p: Promise<unknown>) => p);
    swHandlers.get('notificationclick')?.({ notification: { close: vi.fn(), data: { url: '/#/c/stale' } }, waitUntil: again });
    await again.mock.results[0]!.value;
    await vi.advanceTimersByTimeAsync(PENDING_TAP_MS);
    const stale = { postMessage: vi.fn() };
    swHandlers.get('message')?.({ data: { type: HELLO_MESSAGE }, source: stale });
    expect(stale.postMessage).not.toHaveBeenCalled();
    expect(api.openWindow).toHaveBeenCalled();
  });

  it('the capture hook refuses a url outside this app', async () => {
    const api = arm();
    const open = (window as unknown as { __idxOpen: (url: string) => Promise<string> }).__idxOpen;
    expect(await open('https://evil.example/phish')).toBe('opened');
    expect(api.openWindow).toHaveBeenCalledWith('/');
  });
});
