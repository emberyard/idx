import { afterEach, describe, expect, it } from 'vitest';
import { size } from '@idx/tokens';
import { READING_FRAME } from '#config';
import { autoSize, scaleOf } from '../display/displayScale';
import { applyReadingFrame, charsPerLine, opensChangesByItself, readingColumnPx, readingMeasurePx, readingTypeStep } from './readingFrame';

const gutter = Number.parseFloat(size.gutter);

describe('reading column that grows with the window', () => {
  it('is 760 px up to 1280 and 1100 px from 3840, a straight line between', () => {
    expect(readingColumnPx(800)).toBe(760);
    expect(readingColumnPx(1280)).toBe(760);
    expect(readingColumnPx(1440)).toBeGreaterThan(760);
    expect(readingColumnPx(1440)).toBeLessThan(readingColumnPx(2560));
    expect(readingColumnPx(2560)).toBeLessThan(readingColumnPx(3840));
    expect(readingColumnPx(3840)).toBe(1100);
    expect(readingColumnPx(5120)).toBe(1100);
  });
  it('the measure is the column less the two gutters', () => {
    expect(readingMeasurePx(3840)).toBe(1100 - 2 * gutter);
  });
});

describe('type steps on a big window', () => {
  it('stays on the token size under 1920, then 16, 17 and 18 px', () => {
    expect(readingTypeStep(1440)).toBeNull();
    expect(readingTypeStep(1919)).toBeNull();
    expect(readingTypeStep(1920)?.px).toBe(16);
    expect(readingTypeStep(2560)?.px).toBe(17);
    expect(readingTypeStep(3839)?.px).toBe(17);
    expect(readingTypeStep(3840)?.px).toBe(18);
    expect(readingTypeStep(2560, 1.15)).toBeNull();
    expect(readingTypeStep(3840, 1.3)).toBeNull();
  });
});

describe('line length', () => {
  const zoomAt = (w: number) => scaleOf(autoSize(w));
  it('stays between 75 and 90 characters at every window width (the column grows, the line does not)', () => {
    for (const w of [1280, 1440, 1920, 2400, 2560, 3200, 3840, 5120]) {
      const cpl = charsPerLine(w, zoomAt(w));
      expect(cpl, `${w}`).toBeGreaterThanOrEqual(75);
      expect(cpl, `${w}`).toBeLessThanOrEqual(90);
    }
  });
  it('the prose cap is em of the text, so it follows the type and not the window', () => {
    const w = 3840;
    const px = readingTypeStep(w, 1)!.px;
    expect(READING_FRAME.proseEm * px).toBeLessThan(readingMeasurePx(w));
  });
  it('Display zoom and the type step never stack: a step that applies lands on the size the person should see, and a zoom that already reads bigger wins', () => {
    for (const w of [1920, 2560, 3840]) {
      const z = zoomAt(w);
      const target = READING_FRAME.typeSteps.find((s) => w >= s.minWidth)!.px;
      const step = readingTypeStep(w, z);
      if (step) expect(Math.abs(step.px * z - target)).toBeLessThan(z);
      else expect(15 * z).toBeGreaterThanOrEqual(target - 1);
    }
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
    expect(root.style.getPropertyValue('--chat-measure')).toBe(`${1100 - 2 * gutter}px`);
    expect(root.style.getPropertyValue('--idx-text-read')).toBe('18px');
    applyReadingFrame(root, 1440);
    expect(root.style.getPropertyValue('--idx-text-read')).toBe('');
    expect(root.style.getPropertyValue('--chat-measure')).not.toBe('');
  });
});
