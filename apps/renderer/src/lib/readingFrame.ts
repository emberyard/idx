import { READING_FRAME } from '#config';
import { useEffect } from 'react';
import { size, text } from '@idx/tokens';
import { usePrefs } from '../theme/prefs';

const gutter = (): number => Number.parseFloat(size.gutter);

/** The whole reading column (content and both gutters) for a window `windowPx` wide: 880 up to 1280 px, 1100 from 2560 px, a straight line between. */
export function readingColumnPx(windowPx: number): number {
  const { columnMin, columnMax, growFrom, growTo } = READING_FRAME;
  const t = Math.min(1, Math.max(0, (windowPx - growFrom) / (growTo - growFrom)));
  return Math.round(columnMin + t * (columnMax - columnMin));
}

/** The content width of the reading column (what `--chat-measure` holds). */
export function readingMeasurePx(windowPx: number): number {
  return readingColumnPx(windowPx) - 2 * gutter();
}

const baseRead = (): number => Number.parseFloat(text.read[0]);

/**
 * The answer-text size (CSS px) for a window: 16, 17, 18 from the steps in `READING_FRAME`, the token size below the first step.
 * The step is the CSS size, so it never goes down as the window grows; Display size zoom scales it on top, like all text.
 * Null where the token size already reads at least that big.
 */
export function readingTypeStep(windowPx: number): { px: number; leading: number } | null {
  const step = READING_FRAME.typeSteps.find((s) => windowPx >= s.minWidth);
  if (!step || step.px <= baseRead()) return null;
  return { px: step.px, leading: step.leading };
}

/** Characters on a full line of answer prose at a window width: the measure (the column's content, capped at the prose measure in em of the text) over the average character width. */
export function charsPerLine(windowPx: number): number {
  const px = readingTypeStep(windowPx)?.px ?? baseRead();
  const measure = Math.min(readingMeasurePx(windowPx), READING_FRAME.proseEm * px);
  return Math.round(measure / (READING_FRAME.avgCharEm * px));
}

/** Changes opens beside a chat on its own only on a wide window and only when the chat has file changes. */
export function opensChangesByItself(windowPx: number, fileChanges: number): boolean {
  return windowPx >= READING_FRAME.panelMinWidth && fileChanges > 0;
}

/** Paints the column width and the type step on the root, and keeps them in step with the window. Below the first step nothing is set, so the token sizes apply. */
export function applyReadingFrame(root: HTMLElement, windowPx: number): void {
  root.style.setProperty('--chat-measure', `${readingMeasurePx(windowPx)}px`);
  const step = readingTypeStep(windowPx);
  if (step) {
    root.style.setProperty('--idx-text-read', `${step.px}px`);
    root.style.setProperty('--idx-leading-read', `${step.leading}px`);
  } else {
    root.style.removeProperty('--idx-text-read');
    root.style.removeProperty('--idx-leading-read');
  }
}

export function useReadingFrame(): void {
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => applyReadingFrame(root, window.outerWidth || window.innerWidth);
    apply();
    window.addEventListener('resize', apply);
    const unsub = usePrefs.subscribe(apply);
    return () => {
      window.removeEventListener('resize', apply);
      unsub();
      root.style.removeProperty('--chat-measure');
      root.style.removeProperty('--idx-text-read');
      root.style.removeProperty('--idx-leading-read');
    };
  }, []);
}
