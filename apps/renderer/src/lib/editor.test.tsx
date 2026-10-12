import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { usePrefs } from '../theme/prefs';
import { OPEN_IN } from '#config';
import { openInTargets, resolveEditor, useEditor, useInstalledEditors } from './editor';

beforeEach(() => { useInstalledEditors.setState({ list: null, loading: false }); });

describe('resolveEditor (audit D4)', () => {
  it('D4: Cursor until one is chosen, else the first installed in the Open-in order; the system default when none is installed', () => {
    expect(OPEN_IN.defaultEditor).toBe('cursor');
    expect(resolveEditor(null, ['xcode', 'zed', 'vscode', 'cursor'])).toBe('cursor');
    expect(resolveEditor(null, ['xcode', 'zed', 'vscode'])).toBe('vscode');
    expect(resolveEditor(null, ['sublime'])).toBe('sublime');
    expect(resolveEditor(null, ['zed', 'xcode'])).toBe('zed');
    expect(resolveEditor(null, [])).toBe('default');
    expect(resolveEditor(null, null)).toBe('default');
  });
  it('keeps the saved choice while it is installed (or not yet known), else falls back', () => {
    expect(resolveEditor('vscode', ['cursor', 'vscode'])).toBe('vscode');
    expect(resolveEditor('vscode', null)).toBe('vscode');
    expect(resolveEditor('sublime', ['cursor'])).toBe('cursor');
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
  it('asks the desktop shell once and opens files with the resolved editor', async () => {
    vi.mocked(pm().listEditors).mockResolvedValue(['zed', 'cursor']);
    const a = renderHook(() => useEditor());
    renderHook(() => useEditor());
    await waitFor(() => expect(a.result.current.label).toBe('Cursor'));
    expect(pm().listEditors).toHaveBeenCalledTimes(1);
    a.result.current.open('/p/a.ts');
    expect(pm().openInEditor).toHaveBeenCalledWith('/p/a.ts', 'cursor');
    // Settings ▸ General still picks the plain Open editor.
    act(() => usePrefs.getState().update({ editor: 'zed' }));
    expect(a.result.current.choice).toBe('zed');
  });
});
