import { expect, it } from 'vitest';
import { titleIfTruncated } from './useTruncationTitles';

function box(scroll: number, client: number, textOverflow: string): HTMLElement {
  const el = document.createElement('span');
  el.textContent = ' A long cut-off name ';
  el.style.textOverflow = textOverflow;
  Object.defineProperty(el, 'scrollWidth', { value: scroll });
  Object.defineProperty(el, 'clientWidth', { value: client });
  document.body.appendChild(el);
  return el;
}

it('gives a cut-off ellipsis box its own text as a title, once', () => {
  const el = box(300, 100, 'ellipsis');
  expect(titleIfTruncated(el)).toBe(true);
  expect(el.title).toBe('A long cut-off name');
  expect(titleIfTruncated(el)).toBe(false);
});

it('leaves a box that fits, or that does not ellipsize, alone', () => {
  expect(titleIfTruncated(box(100, 100, 'ellipsis'))).toBe(false);
  expect(titleIfTruncated(box(300, 100, 'clip'))).toBe(false);
});
