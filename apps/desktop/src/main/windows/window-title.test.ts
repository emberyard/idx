import { describe, expect, it } from 'vitest';
import { WINDOW_TITLE } from '@idx/protocol/config';
import { finalTitles } from './window-title';

describe('window titles (IDX-159)', () => {
  it('keeps distinct titles as they are', () => {
    expect([...finalTitles([{ id: 'a', title: 'idx' }, { id: 'b', title: 'Sandbox · notes' }, { id: 'c', title: 'Fix login' }], 'IDX').values()])
      .toEqual(['idx', 'Sandbox · notes', 'Fix login']);
  });
  it('numbers duplicates in window order, so the Dock never lists two identical rows', () => {
    expect([...finalTitles([{ id: 'a', title: 'IDX' }, { id: 'b', title: 'IDX' }, { id: 'c', title: 'IDX' }], 'IDX').values()]).toEqual(['IDX', 'IDX 2', 'IDX 3']);
    expect([...finalTitles([{ id: 'a', title: 'IDX' }, { id: 'b', title: 'IDX' }, { id: 'c', title: 'IDX 2' }], 'IDX').values()]).toEqual(['IDX', 'IDX 2', 'IDX 2 2']);
  });
  it('never shows a blank or "Untitled" title', () => {
    expect([...finalTitles([{ id: 'a', title: '  ' }, { id: 'b', title: 'Untitled sandbox' }], 'IDX').values()]).toEqual(['IDX', 'IDX 2']);
  });
  it('cuts long titles', () => {
    const t = finalTitles([{ id: 'a', title: 'x'.repeat(200) }], 'IDX').get('a') ?? '';
    expect(t).toHaveLength(WINDOW_TITLE.maxChars);
    expect(t.endsWith('…')).toBe(true);
  });
});
