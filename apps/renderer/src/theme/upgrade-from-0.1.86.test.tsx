import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { CAPABILITIES_REVISION, CAPABILITIES_SEEN_KEY } from '@idx/protocol/config-default-on';
import { CapabilitiesNotice } from '../shell/CapabilitiesNotice';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from './prefs';

/**
 * Ticket 1385 (release blocker B5): the window prefs blob of the stable 0.1.86 app, read by this build. 0.1.86 stored every key (it had
 * no `prefsChosen` marker) with shortcut hints on by default, and it had no "What IDX can do" list, so no seen revision.
 */
const blob0186 = (over: Record<string, unknown> = {}): Record<string, unknown> => {
  const { prefsChosen: _marker, ...rest } = DEFAULT_PREFS as unknown as Record<string, unknown>;
  return { ...rest, defaultMode: 'plan', chatWidth: 'wide', pinnedModels: ['opus'], recentModelIds: ['opus', 'sonnet'], lastProfileId: 'work', showProjectTabs: true, ...over };
};

beforeEach(() => { localStorage.clear(); });

describe('window prefs from 0.1.86', () => {
  it('his own values come through; a retired key is dropped; no marker yet', () => {
    const p = sanitizePrefs(blob0186(), 'prod');
    expect(p).toMatchObject({ defaultMode: 'plan', chatWidth: 'wide', pinnedModels: ['opus'], recentModelIds: ['opus', 'sonnet'], lastProfileId: 'work', showShortcutHints: true, prefsChosen: [] });
    expect('showProjectTabs' in p).toBe(false);
  });

  it('shortcut hints he switched off on 0.1.86 stay off after the upgrade, and after he changes another pref', () => {
    localStorage.setItem('idx.prefs', JSON.stringify(blob0186({ showShortcutHints: false })));
    expect(sanitizePrefs(JSON.parse(localStorage.getItem('idx.prefs')!), 'prod').showShortcutHints).toBe(false);
    act(() => { usePrefs.setState(sanitizePrefs(JSON.parse(localStorage.getItem('idx.prefs')!), 'prod')); usePrefs.getState().update({ chatWidth: 'narrow' as never }); });
    expect(sanitizePrefs(JSON.parse(localStorage.getItem('idx.prefs')!), 'prod').showShortcutHints).toBe(false);
  });

  it('"New things are on" shows once: 0.1.86 stored no seen revision, and the toast records this one', () => {
    expect(localStorage.getItem(CAPABILITIES_SEEN_KEY)).toBeNull();
    act(() => { useLabsStore.setState({ snapshot: { features: [] }, load: 'ready' }); });
    renderWithIdx(<CapabilitiesNotice />, { state: { boot: { status: 'ready' }, projects: { p1: makeProject({ id: 'p1', path: '/w' }) } } as never });
    expect(localStorage.getItem(CAPABILITIES_SEEN_KEY)).toBe(CAPABILITIES_REVISION);
  });
});
