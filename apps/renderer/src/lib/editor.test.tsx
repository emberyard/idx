import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { usePrefs } from '../theme/prefs';
import { OPEN_IN } from '#config';
import { openInTargets, resolveEditor, useEditor, useInstalledEditors } from './editor';

beforeEach(() => { useInstalledEditors.setState({ list: null, loading: false }); });

describe('resolveEditor (IDX-1247: no editor unless the person chose one)', () => {
  it('nothing chosen: the system default app, even with Cursor installed', () => {
    expect(resolveEditor(null, ['xcode', 'zed', 'vscode', 'cursor'])).toBe('default');
    expect(resolveEditor(null, ['cursor'])).toBe('default');
    expect(resolveEditor(null, [])).toBe('default');
    expect(resolveEditor(null, null)).toBe('default');
  });
  it('keeps the saved choice while it is installed (or not yet known); an uninstalled one falls back to the system default, never another editor', () => {
    expect(resolveEditor('vscode', ['cursor', 'vscode'])).toBe('vscode');
    expect(resolveEditor('vscode', null)).toBe('vscode');
    expect(resolveEditor('sublime', ['cursor'])).toBe('default');
    expect(resolveEditor('default', ['cursor'])).toBe('default');
  });
});

describe('openInTargets (D4: Cursor > Finder > VS Code > Zed > Xcode)', () => {
  it('lists installed editors in Rahul\'s order with Finder second; missing ones and editors outside the order are hidden', () => {
    expect(OPEN_IN.menuOrder).toEqual(['cursor', 'finder', 'vscode', 'zed', 'xcode']);
    expect(openInTargets(['sublime', 'xcode', 'zed', 'vscode', 'cursor'])).toEqual(['cursor', 'finder', 'vscode', 'zed', 'xcode']);
    expect(openInTargets(['xcode', 'zed'])).toEqual(['finder', 'zed', 'xcode']);
    expect(openInTargets([])).toEqual(['finder']);
    expect(openInTargets(null)).toEqual(['finder']);
  });
});

describe('useEditor', () => {
  it('asks the desktop shell once; with nothing chosen it opens files in the system default app, not Cursor', async () => {
    vi.mocked(pm().listEditors).mockResolvedValue(['zed', 'cursor']);
    const a = renderHook(() => useEditor());
    renderHook(() => useEditor());
    await waitFor(() => expect(pm().listEditors).toHaveBeenCalledTimes(1));
    expect(a.result.current.label).toBe('System default');
    a.result.current.open('/p/a.ts');
    expect(pm().openInEditor).toHaveBeenCalledWith('/p/a.ts', 'default');
    // Picking an editor in Settings ▸ General is the only way an editor becomes the plain Open.
    act(() => usePrefs.getState().update({ editor: 'zed' }));
    expect(a.result.current.choice).toBe('zed');
  });
});
