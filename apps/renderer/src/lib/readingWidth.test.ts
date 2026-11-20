import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHAT_WIDTH } from '#config';
import { size } from '@idx/tokens';
import { usePrefs } from '../theme/prefs';

vi.mock('../host/preload', () => ({ preload: () => ({ windowId: 'w1' }) }));
const { readingColumnPx } = await import('./readingFrame');
const { READING_WIDTH, chatColumnPx, chatWidthVars, effectiveChatWidth, autoReadingWidth, clearChatWidth, currentChatWidth, cycleChatWidth, resolveChatWidth, setChatWidth } = await import('./readingWidth');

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
  it('the margins each width leaves at 1920 beside the sidebar: Standard about 380, Wide about 320, Full 12 outside the gutters (32 to the text)', () => {
    const pane = 1920 - sidebar;
    expect((pane - chatColumnPx('standard', 1920, pane)) / 2).toBe(380);
    expect((pane - chatColumnPx('wide', 1920, pane)) / 2).toBe(320);
    expect((pane - chatColumnPx('full', 1920, pane)) / 2 + Number.parseFloat(size.gutter)).toBe(32);
  });
  it('Wide widens the column to 960 and blocks to 1400; Full fills both; a line of answer text keeps the prose measure in every width; Standard keeps the window frame from :root', () => {
    expect(chatWidthVars('standard')).toEqual({});
    expect(chatWidthVars('wide')).toEqual({ '--chat-measure': '960px', '--chat-prose': 'var(--idx-size-prose-measure)', '--chat-block': '1400px' });
    const full = chatWidthVars('full');
    expect(full['--chat-measure']).toBe('calc(100cqw - 64px)');
    expect(full['--chat-block']).toBe(full['--chat-measure']);
    expect(full['--chat-prose']).toBe('var(--idx-size-prose-measure)');
  });
});

