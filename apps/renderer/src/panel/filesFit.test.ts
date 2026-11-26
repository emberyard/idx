import { PANES } from '#config';
import { describe, expect, it } from 'vitest';
import { rowNaturalWidth, treeWant } from './filesFit';

const rect = (el: HTMLElement, left: number, width: number) => {
  el.getBoundingClientRect = () => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0, toJSON: () => ({}) });
};

/** A tree row as FileTree draws it: chevron, icon, the name (cut), with padding and a gap. */
function row(name: string, left: number, width: number, padLeft: number): HTMLElement {
  const b = document.createElement('button');
  b.setAttribute('role', 'treeitem');
  b.style.paddingLeft = `${padLeft}px`;
  b.style.paddingRight = '8px';
  b.style.columnGap = '6px';
  const chevron = document.createElement('span'); rect(chevron, 0, 16);
  const icon = document.createElement('svg') as unknown as HTMLElement; rect(icon, 0, 14);
  const label = document.createElement('span'); label.dataset.kit = 'truncate'; label.textContent = name; rect(label, 0, 40);
  b.append(chevron, icon, label);
  rect(b, left, width);
  return b;
}

const sevenPx = (text: string) => text.length * 7;

describe('Files fits its tree (ticket 1467)', () => {
  it('a row needs its padding, its parts, its gaps and the whole name, not the cut width it was given', () => {
    expect(rowNaturalWidth(row('package.json', 0, 200, 8), sevenPx)).toBe(8 + 8 + 6 * 2 + 16 + 14 + 12 * 7);
  });

  it('the tree wants its widest row plus what sits beside the rows in the panel, plus the pad', () => {
    const panel = document.createElement('aside'); rect(panel, 100, 500);
    const box = document.createElement('div');
    box.append(row('a.md', 112, 476, 8), row('a-much-longer-file-name.tsx', 112, 476, 20));
    panel.append(box);
    const need = 20 + 8 + 12 + 16 + 14 + 27 * 7;
    expect(treeWant(box, panel, sevenPx)).toBe(12 + need + 12 + PANES.filesFitPadPx);
  });

  it('nothing shown, or no way to measure text, is no answer (the panel keeps its default)', () => {
    const panel = document.createElement('aside'); rect(panel, 0, 400);
    const box = document.createElement('div');
    expect(treeWant(box, panel, sevenPx)).toBeNull();
    box.append(row('x', 0, 400, 8));
    expect(treeWant(box, panel, () => null)).toBeNull();
  });
});
