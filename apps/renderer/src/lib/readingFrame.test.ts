import { afterEach, describe, expect, it } from 'vitest';
import { size, text } from '@idx/tokens';
import { READING_FRAME } from '#config';
import { autoRows, autoSize, scaleOf } from '../display/displayScale';
import { applyReadingFrame, charsPerLine, opensChangesByItself, readingColumnPx, readingMeasurePx, readingTypeStep } from './readingFrame';

const gutter = Number.parseFloat(size.gutter);

describe('reading column that grows with the window', () => {
  it('is 760 px up to 1440 and 880 px from 1600, a straight line between', () => {
    expect(readingColumnPx(800)).toBe(760);
    expect(readingColumnPx(1440)).toBe(760);
    expect(readingColumnPx(1520)).toBe(820);
    expect(readingColumnPx(1600)).toBe(880);
    expect(readingColumnPx(3840)).toBe(880);
    expect(readingColumnPx(5120)).toBe(880);
  });
  it('the measure is the column less the two gutters', () => {
    expect(readingMeasurePx(3840)).toBe(880 - 2 * gutter);
  });
});

describe('type steps on a big window', () => {
  it('stays on the token size under 1920, then 16, 17 and 18 px', () => {
    expect(readingTypeStep(1440)).toBeNull();
    expect(readingTypeStep(1919)).toBeNull();
    // IDX-1259 foundations raised reading text to 16: the 1920 step (16) is then the token size itself, so no step is needed there.
    expect(readingTypeStep(1920)?.px ?? Number.parseFloat(text.read[0])).toBe(16);
    expect(readingTypeStep(2560)?.px).toBe(17);
    expect(readingTypeStep(3839)?.px).toBe(17);
    expect(readingTypeStep(3840)?.px).toBe(18);
  });
});

describe('prose size never goes down as the window grows', () => {
  const base = Number.parseFloat(text.read[0]);
  const css = (w: number): number => readingTypeStep(w)?.px ?? base;
  it('the CSS size only rises from 600 to 5120 px wide', () => {
    let prev = 0;
    for (let w = 600; w <= 5120; w += 10) {
      expect(css(w), `${w}`).toBeGreaterThanOrEqual(prev);
      prev = css(w);
    }
  });
  it('is the token size up to 1440, then 16, 17, 18 at 1920, 2560, 3840', () => {
    expect([1280, 1440, 1920, 2560, 3840].map(css)).toEqual([base, base, Math.max(16, base), 17, 18]);
  });
  for (const newLook of [false, true]) {
    it(`the size the person sees (CSS size times Display zoom) only rises too (Auto, new look ${newLook})`, () => {
      let prev = 0;
      for (let w = 600; w <= 5120; w += 10) {
        const seen = css(w) * scaleOf(autoSize(w, null, autoRows(newLook)));
        expect(seen, `${w}`).toBeGreaterThanOrEqual(prev - 0.01);
        prev = seen;
      }
    });
  }
});

describe('line length', () => {
  it('stays between 75 and 90 characters at every window width (the column grows, the line does not)', () => {
    for (const w of [1280, 1440, 1920, 2400, 2560, 3200, 3840, 5120]) {
      const cpl = charsPerLine(w);
      expect(cpl, `${w}`).toBeGreaterThanOrEqual(75);
      expect(cpl, `${w}`).toBeLessThanOrEqual(90);
    }
  });
  it('the prose cap is em of the text, so it follows the type and not the window', () => {
    const w = 3840;
    expect(READING_FRAME.proseEm * readingTypeStep(w)!.px).toBeLessThan(readingMeasurePx(w));
  });
});

describe('Changes opening by itself', () => {
  it('needs a wide window and a chat with file changes (an empty chat never opens an empty pane)', () => {
    expect(opensChangesByItself(2560, 0)).toBe(false);
    expect(opensChangesByItself(1440, 3)).toBe(false);
    expect(opensChangesByItself(1920, 1)).toBe(true);
    expect(opensChangesByItself(3840, 3)).toBe(true);
  });
});

describe('applyReadingFrame', () => {
  afterEach(() => { for (const k of ['--chat-measure', '--idx-text-read', '--idx-leading-read']) document.documentElement.style.removeProperty(k); });
  it('sets the measure and the type, and clears the type again when the window shrinks', () => {
    const root = document.documentElement;
    applyReadingFrame(root, 3840);
    expect(root.style.getPropertyValue('--chat-measure')).toBe(`${880 - 2 * gutter}px`);
    expect(root.style.getPropertyValue('--idx-text-read')).toBe('18px');
    applyReadingFrame(root, 1440);
    expect(root.style.getPropertyValue('--idx-text-read')).toBe('');
    expect(root.style.getPropertyValue('--chat-measure')).not.toBe('');
  });
});
