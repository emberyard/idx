import { describe, expect, it } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { initTheme, resolveTheme, useTheme } from './theme';

describe('theme', () => {
  it('resolves preference against the system', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
  });
  it('follows the system by default and reacts to changes', () => {
    const mq = mockMatchMedia(() => true);
    const off = initTheme();
    expect(document.documentElement.dataset.theme).toBe('dark');
    mq.set(() => false);
    expect(document.documentElement.dataset.theme).toBe('light');
    off();
  });
  it('user override wins and persists', () => {
    mockMatchMedia(() => true);
    const off = initTheme();
    useTheme.getState().setPreference('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('idx.theme')).toBe('light');
    off();
  });
});
