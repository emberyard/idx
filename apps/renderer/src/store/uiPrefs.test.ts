import { watchConnection } from './resync';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import type { HostSettings } from '@idx/protocol/schemas';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { createFakeHost } from '../test/fakeHost';
import { resetSidebarLayout, setFold } from '../sidebar/layout';
import { startUiPrefsFeed, uiPrefsFrom, uiPrefsToImport } from './uiPrefs';

/** A host that keeps its settings like the real one and tells every window (here: the one under test) with `settings.changed`. */
function settingsHost(initial: Partial<HostSettings> = {}) {
  const state: Record<string, unknown> = { sandboxCleanupDays: 0, ...initial };
  const host = createFakeHost({
    'settings.get': () => ({ ...state }) as HostSettings,
    'settings.set': (p: unknown) => { Object.assign(state, p); return { ...state } as HostSettings; },
  });
  return { host, state };
}
let off: (() => void) | null = null;
beforeEach(() => { localStorage.clear(); usePrefs.setState({ ...DEFAULT_PREFS }); });
afterEach(() => { off?.(); off = null; });

describe('ticket 1747: the sidebar prefs are owned by the host', () => {
  it('the one-time import hands the window\'s local copy to the host (only what differs from the default), then marks it done', async () => {
    usePrefs.setState({ sidebarFolds: { chats: false }, chatOrder: 'created', rowLine: false, sidebarItems: {} });
    const { host, state } = settingsHost();
    const feed = startUiPrefsFeed(host); off = feed.off;
    await feed.ready;
    const sets = host.calls.filter((c) => c.method === 'settings.set');
    expect(sets).toHaveLength(1);
    expect(sets[0]!.params).toEqual({ uiSidebarFolds: { chats: false }, uiChatOrder: 'created', uiRowLine: false, uiPrefsImported: true });
    expect(state).toMatchObject({ uiSidebarFolds: { chats: false }, uiChatOrder: 'created', uiRowLine: false, uiPrefsImported: true });
    expect(usePrefs.getState()).toMatchObject({ sidebarFolds: { chats: false }, chatOrder: 'created', rowLine: false });
  });

  it('a second start imports nothing, and the host wins over a stale local copy (a key the host has is never overwritten)', async () => {
    usePrefs.setState({ sidebarFolds: { chats: false }, chatOrder: 'created' });
    const { host } = settingsHost({ uiPrefsImported: true, uiChatOrder: 'recent' });
    const feed = startUiPrefsFeed(host); off = feed.off;
    await feed.ready;
    expect(host.calls.some((c) => c.method === 'settings.set')).toBe(false);
    expect(usePrefs.getState()).toMatchObject({ chatOrder: 'recent', sidebarFolds: {} });
    // and the import itself never overwrites a key the host already holds
    expect(uiPrefsToImport({ ...usePrefs.getState(), chatOrder: 'created' }, { uiChatOrder: 'recent' })).toEqual({});
  });

  it('a change made here is sent to the host as one settings.set with only the keys that changed; the host\'s echo changes nothing more', async () => {
    const { host, state } = settingsHost({ uiPrefsImported: true });
    const feed = startUiPrefsFeed(host); off = feed.off;
    await feed.ready;
    host.calls.length = 0;
    await act(async () => { setFold('chats', false); await Promise.resolve(); });
    await act(async () => { usePrefs.getState().update({ cliMarkColour: false, chatSections: [{ id: 'a', name: 'Now', open: true, chatIds: ['s1'] }] }); await Promise.resolve(); });
    expect(host.calls.filter((c) => c.method === 'settings.set').map((c) => c.params)).toEqual([
      { uiSidebarFolds: { chats: false } },
      { uiCliMarkColour: false, uiChatSections: [{ id: 'a', name: 'Now', open: true, chatIds: ['s1'] }] },
    ]);
    expect(state).toMatchObject({ uiSidebarFolds: { chats: false }, uiCliMarkColour: false });
    await act(async () => { resetSidebarLayout(); await Promise.resolve(); });
    expect(host.calls.filter((c) => c.method === 'settings.set').pop()!.params).toEqual({ uiSidebarFolds: {} });
    // taking the host's answer in never sends it back
    host.calls.length = 0;
    act(() => host.emit('settings.changed', { keys: ['uiChatOrder'], settings: { ...state, uiChatOrder: 'created' } as HostSettings }));
    expect(usePrefs.getState().chatOrder).toBe('created');
    expect(host.calls.filter((c) => c.method === 'settings.set')).toHaveLength(0);
  });

  it('a change made by a chat or another window arrives as settings.changed and shows at once (and an unrelated key is ignored)', async () => {
    const { host, state } = settingsHost({ uiPrefsImported: true });
    const feed = startUiPrefsFeed(host); off = feed.off;
    await feed.ready;
    act(() => host.emit('settings.changed', { keys: ['uiSidebarFolds', 'uiAccentByProject'], settings: { ...state, uiSidebarFolds: { nextUp: true }, uiAccentByProject: { p1: 3 } } as unknown as HostSettings, by: { chatId: 's1', changeId: 'c1' } }));
    expect(usePrefs.getState()).toMatchObject({ sidebarFolds: { nextUp: true }, accentByProject: { p1: 3 } });
    // the local mirror (first paint, an older build) follows
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}')).toMatchObject({ sidebarFolds: { nextUp: true }, accentByProject: { p1: 3 } });
    act(() => host.emit('settings.changed', { keys: ['keepAwake'], settings: { ...state, uiChatOrder: 'created' } as HostSettings }));
    expect(usePrefs.getState().chatOrder).toBeNull();
    // a reset on the host (the key is gone) puts the default back
    act(() => host.emit('settings.changed', { keys: ['uiSidebarFolds', 'uiAccentByProject'], settings: { sandboxCleanupDays: 0 } as HostSettings }));
    expect(usePrefs.getState()).toMatchObject({ sidebarFolds: {}, accentByProject: {} });
  });

  it('an unreachable host leaves the local copy as it was; a reconnect reads again', async () => {
    usePrefs.setState({ chatOrder: 'created' });
    const host = createFakeHost({ 'settings.get': () => { throw new Error('down'); } });
    const feed = startUiPrefsFeed(host); off = feed.off;
    await feed.ready;
    expect(usePrefs.getState().chatOrder).toBe('created');
    watchConnection(host);
    host.calls.length = 0;
    host.setStatus('closed'); host.setStatus('open');
    expect(host.calls.filter((c) => c.method === 'settings.get')).toHaveLength(1);
  });

  it('uiPrefsFrom reads a missing host key as the pref\'s own default', () => {
    expect(uiPrefsFrom({})).toMatchObject({ sidebarItems: {}, chatOrder: null, chatSections: [], sidebarSectionOrder: [], accentByProject: {} });
  });
});
