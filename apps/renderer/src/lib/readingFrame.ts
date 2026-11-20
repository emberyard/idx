import { READING_FRAME } from '#config';
import { useEffect } from 'react';
import { size } from '@idx/tokens';

const gutter = (): number => Number.parseFloat(size.gutter);

/** The whole reading column (content and both gutters) for a window `windowPx` wide: 760 up to 1280 px, 1100 from 3840 px, a straight line between. */
export function readingColumnPx(windowPx: number): number {
  const { columnMin, columnMax, growFrom, growTo } = READING_FRAME;
  const t = Math.min(1, Math.max(0, (windowPx - growFrom) / (growTo - growFrom)));
  return Math.round(columnMin + t * (columnMax - columnMin));
}

/** The content width of the reading column (what `--chat-measure` holds). */
export function readingMeasurePx(windowPx: number): number {
  return readingColumnPx(windowPx) - 2 * gutter();
}

/** The answer-text size for a window: the base size below the first step, then 16, 17, 18. */
export function readingTypeStep(windowPx: number): { px: number; leading: number } | null {
  return READING_FRAME.typeSteps.find((s) => windowPx >= s.minWidth) ?? null;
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
    return () => {
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--chat-measure');
      root.style.removeProperty('--idx-text-read');
      root.style.removeProperty('--idx-leading-read');
    };
  }, []);
}
