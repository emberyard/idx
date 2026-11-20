import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_WIDTH } from '#config';
import { size } from '@idx/tokens';
import { usePrefs } from '../theme/prefs';

vi.mock('../host/preload', () => ({ preload: () => ({ windowId: 'w1' }) }));
const { readingColumnPx } = await import('./readingFrame');
const { READING_WIDTH, autoReadingWidth, clearChatWidth, currentChatWidth, cycleChatWidth, resolveChatWidth, setChatWidth } = await import('./readingWidth');

beforeEach(() => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }));

describe('Auto reading column by window width', () => {
  it('grows from 880 px at 1280 to 1100 px at 2560 and stays there', () => {
    const at = (w: number) => autoReadingWidth(w).cssPx;
    expect(at(1440)).toBeLessThan(at(1920));
    expect(at(1920)).toBeLessThanOrEqual(at(2560));
    expect(at(3840)).toBe(1100);
    expect(at(5120)).toBe(1100);
  });
  it('is exactly 880, 908, 990 and 1100 at 1280, 1440, 1920 and 2560', () => {
    expect([1280, 1440, 1920, 2560, 3840].map((w) => readingColumnPx(w))).toEqual([880, 908, 990, 1100, 1100]);
  });
  it('owner issue 11: beside the default sidebar the room left each side of the column stays modest (no 240 px gutters at 1440 or 1920)', () => {
    for (const w of [1280, 1440, 1920]) {
      const side = (w - 280 - readingColumnPx(w)) / 2;
      expect(side, `${w}`).toBeGreaterThanOrEqual(0);
      expect(side, `${w}`).toBeLessThanOrEqual(330);
    }
    expect((1440 - 280 - readingColumnPx(1440)) / 2).toBeLessThanOrEqual(130);
  });
  it('fills the column of a narrow window (never below 600 of content on the smallest laptop)', () => {
    expect(autoReadingWidth(1024).cssPx).toBeGreaterThanOrEqual(600 + 2 * Number.parseFloat(size.gutter));
    expect(autoReadingWidth(1024).cssPx).toBeLessThanOrEqual(1024 - 240);
  });
  it('never narrower as the window grows', () => {
    const at = [1024, 1440, 1920, 2560, 3840, 5120].map((w) => autoReadingWidth(w).cssPx);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe('chat width (ticket 231)', () => {
  it('every width has a reading-column class; Full is uncapped', () => {
    expect(Object.keys(READING_WIDTH).sort()).toEqual([...CHAT_WIDTH.cycle].sort());
    expect(READING_WIDTH.full).toBe('max-w-none');
  });
  it('the window pick beats the project pick, which beats the Settings default', () => {
    const base = { chatWidth: 'wide' as const, chatWidthByProject: { p: 'narrow' as const }, chatWidthByWindow: { w1: 'full' as const } };
    expect(resolveChatWidth(base, 'p', 'w1')).toEqual({ width: 'full', source: 'window' });
    expect(resolveChatWidth(base, 'p', 'w2')).toEqual({ width: 'narrow', source: 'project' });
    expect(resolveChatWidth(base, 'q', 'w2')).toEqual({ width: 'wide', source: 'default' });
    expect(resolveChatWidth(base, null, 'w2')).toEqual({ width: 'wide', source: 'default' });
  });
  it('a pick is remembered per project and does not touch another project or the default', () => {
    setChatWidth('full', 'project', 'p');
    expect(currentChatWidth('p')).toEqual({ width: 'full', source: 'project' });
    expect(currentChatWidth('q')).toEqual({ width: 'auto', source: 'default' });
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').chatWidthByProject).toEqual({ p: 'full' });
  });
  it('a window pick stays in that window and Use the Settings default clears both', () => {
    setChatWidth('narrow', 'window', 'p');
    setChatWidth('wide', 'project', 'p');
    expect(currentChatWidth('p')).toEqual({ width: 'narrow', source: 'window' });
    clearChatWidth('p');
    expect(currentChatWidth('p')).toEqual({ width: 'auto', source: 'default' });
  });
  it('the shortcut steps through every width and wraps, remembering for the project', () => {
    const seen = [cycleChatWidth('p'), cycleChatWidth('p'), cycleChatWidth('p'), cycleChatWidth('p'), cycleChatWidth('p')];
    expect(seen).toEqual(['narrow', 'medium', 'wide', 'full', 'auto']);
    expect(usePrefs.getState().chatWidthByProject).toEqual({ p: 'auto' });
  });
  it('on Home (no project) the step is for this window only', () => {
    expect(cycleChatWidth(null)).toBe('narrow');
    expect(usePrefs.getState().chatWidthByWindow).toEqual({ w1: 'narrow' });
    expect(usePrefs.getState().chatWidth).toBe('auto');
  });
});
