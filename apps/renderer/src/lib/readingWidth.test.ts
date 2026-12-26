import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_WIDTH } from '#config';
import { size } from '@idx/tokens';
import { usePrefs } from '../theme/prefs';

vi.mock('../host/preload', () => ({ preload: () => ({ windowId: 'w1' }) }));
const { readingColumnPx } = await import('./readingFrame');
const { READING_WIDTH, autoColumnPx, chatColumnPx, chatWidthVars, effectiveChatWidth, autoReadingWidth, clearChatWidth, currentChatWidth, cycleChatWidth, resolveChatWidth, setChatWidth } = await import('./readingWidth');

beforeEach(() => usePrefs.getState().update({ chatWidth: 'auto', chatWidthByProject: {}, chatWidthByWindow: {} }));

describe('Auto reading column by window width', () => {
  it('grows from 760 px at 1440 to 860 px at 1600 and stays there', () => {
    const at = (w: number) => autoReadingWidth(w).cssPx;
    expect(at(1440)).toBeLessThan(at(1920));
    expect(at(1920)).toBeLessThanOrEqual(at(2560));
    expect(at(3840)).toBe(860);
    expect(at(5120)).toBe(860);
  });
  it('is exactly 760, 760, 860 and 860 at 1280, 1440, 1920 and 2560', () => {
    expect([1280, 1440, 1920, 2560, 3840].map((w) => readingColumnPx(w))).toEqual([760, 760, 860, 860, 860]);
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
    // IDX-1259: one class; the chat column's variables carry the width (chatWidthVars).
    expect(new Set(Object.values(READING_WIDTH))).toEqual(new Set(['max-w-chat-auto']));
  });
  it('the window pick beats the project pick, which beats the Settings default', () => {
    const base = { chatWidth: 'wide' as const, chatWidthByProject: { p: 'standard' as const }, chatWidthByWindow: { w1: 'full' as const } };
    expect(resolveChatWidth(base, 'p', 'w1')).toEqual({ width: 'full', source: 'window' });
    expect(resolveChatWidth(base, 'p', 'w2')).toEqual({ width: 'standard', source: 'project' });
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
    setChatWidth('standard', 'window', 'p');
    setChatWidth('wide', 'project', 'p');
    expect(currentChatWidth('p')).toEqual({ width: 'standard', source: 'window' });
    clearChatWidth('p');
    expect(currentChatWidth('p')).toEqual({ width: 'auto', source: 'default' });
  });
  it('the shortcut steps through every width and wraps, remembering for the project', () => {
    const seen = [cycleChatWidth('p'), cycleChatWidth('p'), cycleChatWidth('p'), cycleChatWidth('p')];
    expect(seen).toEqual(['standard', 'wide', 'full', 'auto']);
    expect(usePrefs.getState().chatWidthByProject).toEqual({ p: 'auto' });
  });
  it('on Home (no project) the step is for this window only', () => {
    expect(cycleChatWidth(null)).toBe('standard');
    expect(usePrefs.getState().chatWidthByWindow).toEqual({ w1: 'standard' });
    expect(usePrefs.getState().chatWidth).toBe('auto');
  });
});

describe('IDX-1259 chat width: Standard, Wide, Full and Auto', () => {
  const sidebar = 280;
  const windows = [1000, 1280, 1440, 1600, 1920, 2560, 3840];
  it('Auto is Wide from a 1600 px window and Standard below', () => {
    expect(effectiveChatWidth('auto', 1599)).toBe('standard');
    expect(effectiveChatWidth('auto', 1600)).toBe('wide');
    expect(effectiveChatWidth('standard', 3840)).toBe('standard');
    expect(effectiveChatWidth('full', 1000)).toBe('full');
  });
  it('sweep: every width fits the chat area, never shrinks as the window grows, and Standard <= Wide <= Full (bar Full\'s 32 px margin)', () => {
    let prev = { standard: 0, wide: 0, full: 0 };
    for (const w of windows) {
      const pane = w - sidebar;
      const col = { standard: chatColumnPx('standard', w, pane), wide: chatColumnPx('wide', w, pane), full: chatColumnPx('full', w, pane) };
      for (const k of ['standard', 'wide', 'full'] as const) {
        expect(col[k], `${k} ${w}`).toBeLessThanOrEqual(pane);
        expect(col[k], `${k} ${w}`).toBeGreaterThanOrEqual(prev[k]);
      }
      expect(col.standard, `${w}`).toBeLessThanOrEqual(col.wide);
      // Full keeps 32 px to the text even when Wide already fills a small chat area.
      expect(col.full, `${w}`).toBeGreaterThanOrEqual(Math.min(col.wide, pane - 24));
      prev = col;
    }
  });
  it('the margins each width leaves at 1920 beside the sidebar: Standard and Wide about 390, Full 12 outside the gutters (32 to the text)', () => {
    const pane = 1920 - sidebar;
    expect((pane - chatColumnPx('standard', 1920, pane)) / 2).toBe(390);
    expect((pane - chatColumnPx('wide', 1920, pane)) / 2).toBe(390);
    expect((pane - chatColumnPx('full', 1920, pane)) / 2 + Number.parseFloat(size.gutter)).toBe(32);
  });
  it('Standard is a 820 column; Wide goes up to 1400 with blocks at the full column; Full fills both; Wide keeps a 110-character prose line', () => {
    expect(chatWidthVars('standard')['--chat-measure']).toContain('820px');
    expect(chatWidthVars('wide')['--chat-measure']).toContain('1400px');
    expect(chatWidthVars('wide')['--chat-prose']).toBe('110ch');
    const full = chatWidthVars('full');
    expect(full['--chat-measure']).toBe('calc(100cqw - 64px)');
    expect(full['--chat-block']).toBe(full['--chat-measure']);
  });
});


describe('Auto column: one text line (ticket 1899), message box never nearer than 24 px to the edge of the region; blocks up to clamp(820, 62%, 1200)', () => {
  const SIDEBAR = 268;
  const DETAILS = 420;
  const cases: Array<[number, number, number, number]> = [
    // window, region without Details, column without Details, column with Details open
    [1440, 1440 - SIDEBAR, 760, 744],
    [1920, 1920 - SIDEBAR, 760, 760],
    [2226, 2226 - SIDEBAR, 760, 760],
    [2560, 2560 - SIDEBAR, 760, 760],
  ];
  for (const [win, region, bare, withDetails] of cases) {
    it(`a ${win} px window: ${bare} px alone, ${withDetails} px with Details open`, () => {
      expect(Math.round(autoColumnPx(region))).toBe(bare);
      expect(Math.round(autoColumnPx(region - DETAILS))).toBe(withDetails);
    });
  }
  it('below 820 it is the region less 4 px each side (the 20 px gutter makes 24); Standard is 820 and Wide goes up to 1400', () => {
    expect(autoColumnPx(700)).toBe(692);
    expect(autoColumnPx(2300, 'standard')).toBe(820);
    expect(autoColumnPx(2300, 'wide')).toBe(1400);
    expect(autoColumnPx(1500, 'wide')).toBe(930);
  });
  it('the CSS carries the same clamp, so the column follows the region and never moves while a reply streams', () => {
    const v = chatWidthVars('auto');
    expect(v['--chat-block']).toContain('clamp(820px, 62cqw, 1200px)');
    expect(v['--chat-block']).toContain('100cqw - 8px');
    expect(v['--chat-measure']).toContain('100cqw - 8px');
    // IDX-1485: the prose line obeys the config cap (live:display measured 105-148 characters with 110ch).
    // The prose line is the column itself: a fixed number of em of the answer text.
    expect(v['--chat-prose']).toBe(v['--chat-measure']);
    const em = Number(/min\((\d+) \* var\(--idx-text-read\)/.exec(v['--chat-measure']!)?.[1]);
    expect(em * CHAT_WIDTH.charsPerEm).toBeLessThanOrEqual(CHAT_WIDTH.autoMaxLineChars);
  });
});
