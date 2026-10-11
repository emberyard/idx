import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { usePrefs } from '../theme/prefs';
import { resolveEditor, useEditor, useInstalledEditors } from './editor';

beforeEach(() => { useInstalledEditors.setState({ list: null, loading: false }); });

describe('resolveEditor (audit D4)', () => {
  it('first installed editor until one is chosen; the system default when none is installed', () => {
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

describe('useEditor', () => {
  it('asks the desktop shell once and opens files with the resolved editor', async () => {
    vi.mocked(pm().listEditors).mockResolvedValue(['zed', 'cursor']);
    const a = renderHook(() => useEditor());
    renderHook(() => useEditor());
    await waitFor(() => expect(a.result.current.label).toBe('Zed'));
    expect(pm().listEditors).toHaveBeenCalledTimes(1);
    a.result.current.open('/p/a.ts');
    expect(pm().openInEditor).toHaveBeenCalledWith('/p/a.ts', 'zed');
    act(() => usePrefs.getState().update({ editor: 'cursor' }));
    expect(a.result.current.choice).toBe('cursor');
  });
});
