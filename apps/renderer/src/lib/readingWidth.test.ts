import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_WIDTH } from '#config';
import { usePrefs } from '../theme/prefs';

vi.mock('../host/preload', () => ({ preload: () => ({ windowId: 'w1' }) }));
const { READING_WIDTH, autoReadingWidth, clearChatWidth, currentChatWidth, cycleChatWidth, resolveChatWidth, setChatWidth } = await import('./readingWidth');

beforeEach(() => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }));

describe('Auto reading column by window width (IDX-406)', () => {
  it('laptop widths are unchanged: the floor to Medium (736 to 960 px)', () => {
    // The sidebar default is narrower than the old 256, so 62% of the column sits a little above the 736 floor and still inside Medium.
    expect(autoReadingWidth(1440).cssPx).toBeGreaterThanOrEqual(736);
    expect(autoReadingWidth(1440).cssPx).toBeLessThan(960);
    expect(autoReadingWidth(1920).cssPx).toBeGreaterThan(1000);
    expect(autoReadingWidth(1920).cssPx).toBeLessThan(1200);
  });
  it('a 2560 window (Display size Comfortable) reaches the cap', () => {
    expect(autoReadingWidth(2560).cssPx).toBe(1152);
  });
  // ticket 926 (coordinator decision, reverses the IDX-406 "at least 50% of a 4K screen" rule): the column stops at 1.5x the prose line so
  // code, tables, cards, bubbles and the message box share one edge with the sentences; a 4K window's extra width is for the panel and columns.
  it('3840 and 5120 stop at the 1152 px cap (1.5x the prose line)', () => {
    for (const w of [3840, 5120]) expect(autoReadingWidth(w).cssPx).toBe(1152);
    expect(autoReadingWidth(3840).share).toBeLessThan(0.5);
  });
  it('never narrower as the window grows', () => {
    const at = [1440, 1920, 2560, 3840, 5120].map((w) => autoReadingWidth(w).cssPx);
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
