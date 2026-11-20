import { describe, expect, it } from 'vitest';
import { centreWideBlocks, wideShift } from './wideBlockCentre';

describe('IDX-1259: a wide block grows the same amount each side of the column', () => {
  it('shift is half the overflow, never negative', () => {
    expect(wideShift(720, 720)).toBe(0);
    expect(wideShift(500, 720)).toBe(0);
    expect(wideShift(1100, 720)).toBe(190);
  });
  it('a block wider than the column moves left by half; one that fits keeps the left edge', () => {
    const root = document.createElement('div');
    Object.defineProperty(root, 'clientWidth', { value: 720 });
    const code = document.createElement('div'); code.dataset.wideBlock = '';
    Object.defineProperty(code, 'offsetWidth', { value: 1000 });
    const table = document.createElement('div'); table.dataset.wideBlock = '';
    Object.defineProperty(table, 'offsetWidth', { value: 400 });
    root.append(code, table);
    centreWideBlocks(root);
    expect(code.style.getPropertyValue('--wide-shift')).toBe('140px');
    expect(table.style.getPropertyValue('--wide-shift')).toBe('');
  });
});
