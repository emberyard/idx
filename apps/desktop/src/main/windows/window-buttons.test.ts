import { describe, expect, it } from 'vitest';
import { windowButtonsShown } from './window-buttons';

describe('windowButtonsShown (IDX-1259)', () => {
  it('a Mac window shows them, zoomed or not (only full screen is asked about)', () => {
    expect(windowButtonsShown('darwin', false)).toBe(true);
  });
  it('native full screen has none', () => {
    expect(windowButtonsShown('darwin', true)).toBe(false);
  });
  it('other platforms draw none over the page', () => {
    expect(windowButtonsShown('win32', false)).toBe(false);
    expect(windowButtonsShown('linux', false)).toBe(false);
  });
});
