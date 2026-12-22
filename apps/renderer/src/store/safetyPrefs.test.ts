import { watchConnection } from './resync';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useToasts } from '../ui/Toast';
import { createFakeHost, fakeSafety } from '../test/fakeHost';
import { startSafetyFeed, useSafetyState } from './safetyPrefs';
import { setProjectTrust, setGlobalTrust, confirmBypass, bypassConfirmed } from './modes';

const reset = (): void => {
  localStorage.clear();
  usePrefs.setState({ ...DEFAULT_PREFS, trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: 'ask' });
  useSafetyState.setState({ state: 'loading' });
  useToasts.setState({ items: [] });
};
let off: (() => void) | null = null;
beforeEach(reset);
afterEach(() => { off?.(); off = null; });

describe('safety prefs come from the host (ticket 412)', () => {
  it('adopts the host answer; a host that never chose a default mode means the app default (Balanced)', async () => {
    const host = createFakeHost(fakeSafety({ trustByProject: { p1: 'careful' }, bypassConfirmed: { p1: true }, alwaysBypass: true }));
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    expect(useSafetyState.getState().state).toBe('ready');
    expect(usePrefs.getState()).toMatchObject({ trustByProject: { p1: 'careful' }, bypassConfirmed: { p1: true }, alwaysBypass: true, defaultMode: 'accept-edits' });
  });

  it('an unreachable host leaves the most careful values and says so once; nothing is guessed from storage', async () => {
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, alwaysBypass: true, trustByProject: { p1: 'full' }, bypassConfirmed: { p1: true } }));
    const host = createFakeHost({ 'safety.get': () => { throw new Error('down'); } });
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    expect(useSafetyState.getState().state).toBe('unreachable');
    expect(usePrefs.getState()).toMatchObject({ trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: 'ask' });
    expect(useToasts.getState().items).toHaveLength(1);
    // the stored values are untouched: a later working host can still import them
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}')).toMatchObject({ alwaysBypass: true, trustByProject: { p1: 'full' } });
  });

  it('the first start imports an older build\'s localStorage once, then clears it; the host is the single source', async () => {
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, chatWidth: 'wide', alwaysBypass: true, alwaysBypassIntroduced: true, defaultMode: 'plan', trustByProject: { p1: 'careful', bad: 'root' }, bypassConfirmed: { p2: true } }));
    const safe = fakeSafety({ imported: false });
    const host = createFakeHost(safe);
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    const imp = host.calls.filter((c) => c.method === 'safety.import');
    expect(imp).toHaveLength(1);
    expect(imp[0]!.params).toEqual({ trustByProject: { p1: 'careful' }, bypassConfirmed: { p2: true }, alwaysBypass: true, alwaysBypassIntroduced: true, defaultMode: 'plan' }); // junk level dropped before it was sent
    expect(safe.snapshot()).toMatchObject({ imported: true, trustByProject: { p1: 'careful' }, alwaysBypass: true, defaultMode: 'plan' });
    const blob = JSON.parse(localStorage.getItem('idx.prefs') ?? '{}');
    expect(blob.chatWidth).toBe('wide'); // other prefs stay
    for (const k of ['trustByProject', 'bypassConfirmed', 'alwaysBypass', 'alwaysBypassIntroduced', 'defaultMode']) expect(blob).not.toHaveProperty(k);
    expect(usePrefs.getState()).toMatchObject({ trustByProject: { p1: 'careful' }, alwaysBypass: true });
  });

  it('a second start does not import again, and a host that already has the values wins over a stale local copy', async () => {
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, alwaysBypass: true, trustByProject: { p1: 'full' } }));
    const host = createFakeHost(fakeSafety({ imported: true, trustByProject: { p1: 'careful' } }));
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    expect(host.calls.some((c) => c.method === 'safety.import')).toBe(false);
    expect(usePrefs.getState()).toMatchObject({ alwaysBypass: false, trustByProject: { p1: 'careful' } });
  });

  it('a change is sent key by key and only the keys that changed', async () => {
    const safe = fakeSafety({ trustByProject: { a: 'full' } });
    const host = createFakeHost(safe);
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    await act(async () => { setProjectTrust('b', 'careful'); await Promise.resolve(); });
    await act(async () => { confirmBypass('c'); await Promise.resolve(); });
    await act(async () => { setGlobalTrust('full'); await Promise.resolve(); });
    const sets = host.calls.filter((c) => c.method === 'safety.set').map((c) => c.params);
    expect(sets[0]).toEqual({ trustByProject: { b: 'careful' } });
    expect(sets[1]).toEqual({ bypassConfirmed: { c: true } });
    expect(sets[2]).toEqual({ alwaysBypass: true, alwaysBypassIntroduced: true });
    expect(safe.snapshot()).toMatchObject({ trustByProject: { a: 'full', b: 'careful' }, bypassConfirmed: { c: true }, alwaysBypass: true });
  });

  it('another window\'s change arrives as safety.changed, and clearing site data afterwards loses nothing', async () => {
    const host = createFakeHost(fakeSafety());
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    act(() => host.emit('safety.changed', { trustByProject: { z: 'full' }, bypassConfirmed: { z: true }, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: null, imported: true }));
    expect(usePrefs.getState().trustByProject).toEqual({ z: 'full' });
    expect(bypassConfirmed('z')).toBe(true);
    localStorage.clear();
    usePrefs.getState().update({ chatWidth: 'wide' });
    expect(usePrefs.getState().trustByProject).toEqual({ z: 'full' });
  });

  it('a refused save tells the person and re-reads the host answer, so the screen never shows a level the host lacks', async () => {
    const safe = fakeSafety({ trustByProject: { a: 'balanced' } });
    const host = createFakeHost({ ...safe, 'safety.set': () => { throw new Error('refused'); } });
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    await act(async () => { setProjectTrust('a', 'full'); await new Promise((r) => setTimeout(r, 0)); });
    expect(useToasts.getState().items.some((t) => t.tone === 'error')).toBe(true);
    expect(usePrefs.getState().trustByProject).toEqual({ a: 'balanced' });
  });

  it('re-reads after a reconnect and ignores an open that is not a reconnect', async () => {
    const host = createFakeHost(fakeSafety());
    const feed = startSafetyFeed(host); off = feed.off;
    await feed.ready;
    watchConnection(host);
    host.calls.length = 0;
    host.setStatus('closed');
    host.setStatus('open');
    expect(host.calls.filter((c) => c.method === 'safety.get')).toHaveLength(1);
    host.setStatus('open');
    expect(host.calls.filter((c) => c.method === 'safety.get')).toHaveLength(1);
  });

  it('an open while the first load is in flight does not import twice', async () => {
    const safe = fakeSafety({ imported: false });
    const waiters: ((v: ReturnType<typeof safe.snapshot>) => void)[] = [];
    const host = createFakeHost({ ...safe, 'safety.get': () => new Promise((resolve) => { waiters.push(resolve); }) });
    const feed = startSafetyFeed(host); off = feed.off;
    host.setStatus('open');
    const snap = safe.snapshot();
    for (const w of [...waiters]) w(snap);
    await feed.ready;
    await Promise.resolve();
    await Promise.resolve();
    expect(host.calls.filter((c) => c.method === 'safety.import')).toHaveLength(1);
  });

  it('the fake host rejects wrong shapes like the real one', async () => {
    const host = createFakeHost(fakeSafety());
    await expect(host.call('safety.set', { trustByProject: { a: 'root' } } as never)).rejects.toThrow();
    await expect(host.call('safety.set', { alwaysBypass: 'yes' } as never)).rejects.toThrow();
    await expect(host.call('safety.set', { stray: 1 } as never)).rejects.toThrow();
    await expect(host.call('safety.import', { bypassConfirmed: { a: false } } as never)).rejects.toThrow();
  });
});
