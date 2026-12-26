import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

// The fixture shots root: scene ids are one list, an unknown id is refused, the "drawn" ack waits for layout and presented frames, and no two scenes draw the same.
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
  const React = require('react');
  const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
  return { ...actual, SafeAreaProvider: (p: object) => React.createElement(actual.SafeAreaProvider, { ...p, initialMetrics: metrics }) };
});
import { SCENES, ShotApp, afterFrames, sceneOf, seed, shotPort } from '../src/shots';

const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const ids = require('../src/shots-scene-ids.json') as string[];

type Json = { type: string; props: Record<string, unknown>; children: Array<Json | string> | null };
/** The drawn tree as text: element types, plain props and strings (functions and elements left out). */
const sig = (n: Json | string | null | Json[]): string => {
  if (n === null) return '';
  if (typeof n === 'string') return JSON.stringify(n);
  if (Array.isArray(n)) return n.map(sig).join('');
  const props = Object.entries(n.props).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => `${k}=${String(v)}`).join(' ');
  return `<${n.type} ${props}>${(n.children ?? []).map(sig).join('')}</>`;
};
const firstWith = (n: Json | string | null | Json[], key: string): Json | null => {
  if (!n || typeof n === 'string') return null;
  if (Array.isArray(n)) { for (const c of n) { const f = firstWith(c, key); if (f) return f; } return null; }
  if (typeof n.props[key] === 'function') return n;
  for (const c of n.children ?? []) { const f = firstWith(c, key); if (f) return f; }
  return null;
};

describe('scene ids', () => {
  it('the id list the capture script reads is exactly the scenes', () => {
    expect([...ids].sort()).toEqual(Object.keys(SCENES).sort());
  });
  it('an unknown id is not a scene (no fallback to the Inbox), a prototype name neither', () => {
    expect(sceneOf('does-not-exist')).toBeNull();
    expect(sceneOf('toString')).toBeNull();
    expect(sceneOf('inbox')).toBe(SCENES.inbox);
  });
});

describe('every scene draws something of its own', () => {
  afterEach(async () => { await cleanup(); });
  it('no two scenes render the same tree', async () => {
    const seen = new Map<string, string>();
    for (const id of ids) {
      seed(id);
      const sc = sceneOf(id)!;
      await render(<SafeAreaProvider initialMetrics={frame}>{sc.screen(id)}</SafeAreaProvider>);
      // A scene may change once by itself shortly after it is drawn (a request that changed under the sheet).
      await act(async () => { await new Promise<void>((r) => { setTimeout(r, 100); }); });
      const tree = sig(screen.toJSON() as Json | Json[] | null);
      const twin = seen.get(tree);
      expect({ id, twin }).toEqual({ id, twin: undefined });
      seen.set(tree, id);
      await cleanup();
    }
  }, 120_000);
});

/** Frames the test presents by hand: nothing happens on a timer. */
const frames: Array<(t: number) => void> = [];
const present = () => { const f = frames.splice(0); f.forEach((cb) => cb(0)); };
const g = globalThis as { requestAnimationFrame: unknown; cancelAnimationFrame: unknown };
const realRaf = { raf: g.requestAnimationFrame, cancel: g.cancelAnimationFrame };
beforeEach(() => {
  frames.length = 0;
  g.requestAnimationFrame = (cb: (t: number) => void) => frames.push(cb);
  g.cancelAnimationFrame = (id: number) => { delete frames[id - 1]; };
});
afterEach(() => { g.requestAnimationFrame = realRaf.raf; g.cancelAnimationFrame = realRaf.cancel; });

describe('readiness is a drawn frame, not a timer', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  it('afterFrames calls back after two presented frames, however much time passes', () => {
    const cb = jest.fn();
    afterFrames(cb);
    jest.advanceTimersByTime(60_000);
    expect(cb).not.toHaveBeenCalled();
    present();
    expect(cb).not.toHaveBeenCalled();
    present();
    expect(cb).toHaveBeenCalledTimes(1);
  });
  it('a cancelled wait never calls back', () => {
    const cb = jest.fn();
    afterFrames(cb)();
    present(); present();
    expect(cb).not.toHaveBeenCalled();
  });
  it('the port is the build fallback when no launch argument is given', () => {
    expect(shotPort()).toMatch(/^\d+$/);
  });
});

describe('ShotApp acks only after layout, and refuses an unknown scene', () => {
  const calls: string[] = [];
  let sceneReply: { id: string; n: number };
  beforeEach(() => {
    calls.length = 0;
    jest.useFakeTimers();
    (globalThis as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
      calls.push(String(url));
      return { json: async () => sceneReply } as unknown as Response;
    });
  });
  afterEach(async () => { await cleanup(); jest.useRealTimers(); });
  const paths = () => calls.map((c) => new URL(c).pathname);

  it('a known scene: no ack at mount, an ack after layout and two frames', async () => {
    sceneReply = { id: 'inbox', n: 7 };
    await render(<ShotApp />);
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(paths()).not.toContain('/ack');
    // The scene's own wrapper reports layout; frames after that, then the ack.
    const wrapper = firstWith(screen.toJSON() as Json | Json[] | null, 'onLayout')!;
    await act(async () => { (wrapper.props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } }); });
    expect(paths()).not.toContain('/ack');
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(paths()).not.toContain('/ack');
    await act(async () => { present(); });
    expect(paths()).not.toContain('/ack');
    await act(async () => { present(); });
    const ack = calls.find((c) => c.includes('/ack'));
    expect(ack).toContain(encodeURIComponent('inbox:7'));
  });

  it('an unknown scene shows a message, posts /fail, and never acks', async () => {
    sceneReply = { id: 'no-such-scene', n: 2 };
    await render(<ShotApp />);
    await act(async () => { await jest.advanceTimersByTimeAsync(600); });
    expect(screen.getByTestId('unknown-scene')).toHaveTextContent('Unknown scene: no-such-scene');
    expect(paths()).toContain('/fail');
    expect(paths()).not.toContain('/ack');
  });
});
