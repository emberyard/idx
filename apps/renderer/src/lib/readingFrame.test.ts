import { afterEach, describe, expect, it } from 'vitest';
import { size } from '@idx/tokens';
import { applyReadingFrame, opensChangesByItself, readingColumnPx, readingMeasurePx, readingTypeStep } from './readingFrame';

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
