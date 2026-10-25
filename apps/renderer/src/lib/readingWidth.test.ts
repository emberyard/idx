import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_WIDTH } from '#config';
import { usePrefs } from '../theme/prefs';

vi.mock('../host/preload', () => ({ preload: () => ({ windowId: 'w1' }) }));
const { READING_WIDTH, autoReadingWidth, clearChatWidth, currentChatWidth, cycleChatWidth, resolveChatWidth, setChatWidth } = await import('./readingWidth');

beforeEach(() => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }));

describe('Auto reading column by window width (IDX-406)', () => {
  it('laptop widths are unchanged: the floor to Medium (736 to 960 px)', () => {
    expect(autoReadingWidth(1440).cssPx).toBe(736);
    expect(autoReadingWidth(1920).cssPx).toBeGreaterThan(1000);
    expect(autoReadingWidth(1920).cssPx).toBeLessThan(1200);
  });
  it('a 2560 window (Display size Comfortable) sits at the old 1200 cap or just under', () => {
    const w = autoReadingWidth(2560);
    expect(w.cssPx).toBeGreaterThan(1150);
    expect(w.cssPx).toBeLessThanOrEqual(1800);
  });
  it('3840 and 5120 use at least 50% of the screen as transcript (was about 30%) and stay under the cap', () => {
    for (const w of [3840, 5120]) {
      const r = autoReadingWidth(w);
      expect(r.share).toBeGreaterThanOrEqual(0.5);
      expect(r.cssPx).toBeLessThanOrEqual(1800);
    }
    expect(autoReadingWidth(5120).cssPx).toBe(1800);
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
