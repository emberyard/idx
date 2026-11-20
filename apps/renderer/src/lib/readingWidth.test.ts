import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_WIDTH } from '#config';
import { size } from '@idx/tokens';
import { usePrefs } from '../theme/prefs';

vi.mock('../host/preload', () => ({ preload: () => ({ windowId: 'w1' }) }));
const { readingColumnPx } = await import('./readingFrame');
const { READING_WIDTH, autoReadingWidth, clearChatWidth, currentChatWidth, cycleChatWidth, resolveChatWidth, setChatWidth } = await import('./readingWidth');

beforeEach(() => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }));

describe('Auto reading column by window width', () => {
  it('grows from 760 px at 1440 to 880 px at 1600 and stays there', () => {
    const at = (w: number) => autoReadingWidth(w).cssPx;
    expect(at(1440)).toBeLessThan(at(1920));
    expect(at(1920)).toBeLessThanOrEqual(at(2560));
    expect(at(3840)).toBe(880);
    expect(at(5120)).toBe(880);
  });
  it('is exactly 760, 760, 880 and 880 at 1280, 1440, 1920 and 2560', () => {
    expect([1280, 1440, 1920, 2560, 3840].map((w) => readingColumnPx(w))).toEqual([760, 760, 880, 880, 880]);
  });
  it('owner issue 11: the column widens on a wide window, and code and tables may break out to the wide-block cap', () => {
    expect(readingColumnPx(1920)).toBeGreaterThan(readingColumnPx(1280));
    expect(Number.parseFloat(size['chat-wide-block'])).toBeGreaterThan(readingColumnPx(5120));
  });
  it('fills the column of a narrow window (never below 600 of content on the smallest laptop)', () => {
    expect(autoReadingWidth(1024).cssPx).toBeGreaterThanOrEqual(600 + 2 * Number.parseFloat(size.gutter));
    expect(autoReadingWidth(1024).cssPx).toBeLessThanOrEqual(760);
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
