import { describe, expect, it } from 'vitest';
import { applyVimKey, freshVim, type VimBox, type VimKeyIn } from './vim';

const key = (k: string, over: Partial<VimKeyIn> = {}): VimKeyIn => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...over });

function box(text: string, head: number, mode: 'insert' | 'normal' = 'normal'): VimBox {
  return { text, head, memory: { ...freshVim(), mode, undo: [], insertBase: mode === 'insert' ? { text, head } : null } };
}

function press(b: VimBox, k: string, over?: Partial<VimKeyIn>): VimBox {
  return applyVimKey(b, key(k, over)).box;
}

describe('ticket 359 vim keys', () => {
  it('starts as a no-op for modified keys and for IME', () => {
    const b = box('ab', 0);
    expect(applyVimKey(b, key('x', { ctrlKey: true })).handled).toBe(false);
    expect(applyVimKey(b, key('x', { metaKey: true })).handled).toBe(false);
    expect(applyVimKey(b, key('x', { altKey: true })).handled).toBe(false);
    expect(applyVimKey(b, key('x', { isComposing: true })).handled).toBe(false);
  });

  it('Esc leaves insert for normal and steps back one character', () => {
    const r = applyVimKey(box('hi', 2, 'insert'), key('Escape'));
    expect(r.handled).toBe(true);
    expect(r.box.memory.mode).toBe('normal');
    expect(r.box.head).toBe(1);
    expect(r.box.text).toBe('hi');
  });

  it('insert mode does not take Enter or letters', () => {
    const b = box('hi', 2, 'insert');
    expect(applyVimKey(b, key('Enter')).handled).toBe(false);
    expect(applyVimKey(b, key('x')).handled).toBe(false);
  });

  it('normal mode Enter is swallowed and the text stays', () => {
    const r = applyVimKey(box('hi', 1), key('Enter'));
    expect(r.handled).toBe(true);
    expect(r.box.text).toBe('hi');
    expect(r.box.memory.mode).toBe('normal');
  });

  it('moves with h j k l, w b, 0 and $', () => {
    let b = box('one two\nalpha', 0);
    b = press(b, 'w');
    expect(b.head).toBe(4);
    b = press(b, 'b');
    expect(b.head).toBe(0);
    b = press(b, '$');
    expect(b.head).toBe(6);
    b = press(b, '0');
    expect(b.head).toBe(0);
    b = press(b, 'l');
    expect(b.head).toBe(1);
    b = press(b, 'h');
    expect(b.head).toBe(0);
    b = press(b, 'j');
    expect(b.text[b.head]).toBe('a');
    b = press(b, '$');
    b = press(b, 'k');
    expect(b.text[b.head]).toBe('t');
  });

  it('i a A I o enter insert at the vim places', () => {
    const indented = box('  cd', 3);
    expect(press(indented, 'I').head).toBe(2);
    expect(press(indented, 'I').memory.mode).toBe('insert');
    expect(press(box('ab', 0), 'a').head).toBe(1);
    expect(press(box('ab\ncd', 0), 'A').head).toBe(2);
    const opened = press(box('ab\ncd', 0), 'o');
    expect(opened.memory.mode).toBe('insert');
    expect(opened.text).toBe('ab\n\ncd');
    expect(opened.head).toBe(3);
    expect(press(box('ab', 0), 'i').head).toBe(0);
  });

  it('x deletes the character under the caret', () => {
    const b = press(box('cat', 1), 'x');
    expect(b.text).toBe('ct');
    expect(b.head).toBe(1);
  });

  it('dd deletes the line, yy and p put it back below', () => {
    let b = box('one\ntwo\nthree', 4);
    b = press(press(b, 'd'), 'd');
    expect(b.text).toBe('one\nthree');
    b = press(press(box('one\ntwo', 0), 'y'), 'y');
    expect(b.text).toBe('one\ntwo');
    b = press(b, 'p');
    expect(b.text).toBe('one\none\ntwo');
  });

  it('u undoes a delete', () => {
    const cut = press(box('cat', 0), 'x');
    const back = press(cut, 'u');
    expect(back.text).toBe('cat');
    expect(back.head).toBe(0);
  });

  it('u undoes an insert that Esc closed', () => {
    let b = box('ab', 2, 'insert');
    b = { ...b, text: 'abZ', head: 3 };
    b = press(b, 'Escape');
    expect(b.memory.mode).toBe('normal');
    b = press(b, 'u');
    expect(b.text).toBe('ab');
  });

  it('a half dd or yy waits, and another letter cancels it without inserting', () => {
    const waited = press(box('ab', 0), 'd');
    expect(waited.memory.pending).toBe('d');
    expect(waited.text).toBe('ab');
    const cancelled = press(waited, 'l');
    expect(cancelled.text).toBe('ab');
    expect(cancelled.head).toBe(1);
    expect(cancelled.memory.pending).toBe('');
  });
});
