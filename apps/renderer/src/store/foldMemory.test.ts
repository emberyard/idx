import { FOLDS, LIFECYCLE } from '#config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { foldMemory, resetFoldMemoryForTests } from './foldMemory';

const key = (scope: string) => FOLDS.keyPrefix + scope;
const stored = (scope: string) => JSON.parse(localStorage.getItem(key(scope)) ?? 'null');

afterEach(() => { vi.useRealTimers(); });

describe('foldMemory: the user\'s own folds, per scope (IDX-245)', () => {
  it('starts untouched; set remembers both open and closed', () => {
    expect(foldMemory.get('chat-1', 'work-a')).toBeUndefined();
    foldMemory.set('chat-1', 'work-a', true);
    foldMemory.set('chat-1', 'tool-b', false);
    expect(foldMemory.get('chat-1', 'work-a')).toBe(true);
    expect(foldMemory.get('chat-1', 'tool-b')).toBe(false);
    expect(foldMemory.get('chat-2', 'work-a')).toBeUndefined();
  });
  it('is written after the debounce, one entry per chat, and read back after a reload', () => {
    vi.useFakeTimers();
    foldMemory.set('chat-1', 'work-a', true);
    expect(localStorage.getItem(key('chat-1'))).toBeNull();
    vi.advanceTimersByTime(FOLDS.saveDebounceMs + 1);
    expect(stored('chat-1').v.open).toEqual({ 'work-a': true });
    resetFoldMemoryForTests(); // a new page load: nothing cached
    expect(foldMemory.get('chat-1', 'work-a')).toBe(true);
    expect(foldMemory.get('chat-1', 'nope')).toBeUndefined();
  });
  it('flush writes what is pending now (page hide)', () => {
    foldMemory.set('chat-1', 'work-a', true);
    foldMemory.flush();
    expect(stored('chat-1').v.open).toEqual({ 'work-a': true });
  });
  it('setMany and clear: Expand all / Collapse all and back to defaults, with a snapshot for Undo', () => {
    foldMemory.set('c', 'a', true);
    foldMemory.setMany('c', ['a', 'b', 'c'], false);
    expect(foldMemory.all('c')).toEqual({ a: false, b: false, c: false });
    const before = foldMemory.clear('c', ['a', 'b']);
    expect(before).toEqual({ a: false, b: false, c: false });
    expect(foldMemory.all('c')).toEqual({ c: false });
    foldMemory.restore('c', before);
    expect(foldMemory.all('c')).toEqual({ a: false, b: false, c: false });
    foldMemory.clear('c');
    expect(foldMemory.all('c')).toEqual({});
    foldMemory.flush();
    expect(localStorage.getItem(key('c'))).toBeNull();
  });
  it('notifies only the subscribers of that scope', () => {
    const a = vi.fn(); const b = vi.fn();
    const off = foldMemory.subscribe('a', a); foldMemory.subscribe('b', b);
    foldMemory.set('a', 'x', true);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    foldMemory.set('a', 'x', true); // no change: no notification
    expect(a).toHaveBeenCalledTimes(1);
    off();
    foldMemory.set('a', 'y', true);
    expect(a).toHaveBeenCalledTimes(1);
  });
  it('keeps at most maxEntriesPerChat, dropping the oldest', () => {
    const ids = Array.from({ length: FOLDS.maxEntriesPerChat + 5 }, (_, i) => `f${i}`);
    foldMemory.setMany('c', ids, true);
    const kept = Object.keys(foldMemory.all('c'));
    expect(kept).toHaveLength(FOLDS.maxEntriesPerChat);
    expect(kept[0]).toBe('f5');
    expect(foldMemory.get('c', 'f0')).toBeUndefined();
  });
  it('an entry older than the restore age, or malformed, reads as untouched', () => {
    localStorage.setItem(key('old'), JSON.stringify({ v: { open: { a: true } }, at: Date.now() - LIFECYCLE.restoreMaxAgeMs - 1 }));
    localStorage.setItem(key('bad'), '{not json');
    localStorage.setItem(key('odd'), JSON.stringify({ v: { open: { a: 'yes', b: true } }, at: Date.now() }));
    expect(foldMemory.get('old', 'a')).toBeUndefined();
    expect(foldMemory.get('bad', 'a')).toBeUndefined();
    expect(foldMemory.all('odd')).toEqual({ b: true });
  });
  it('forget and prune remove a deleted chat\'s folds', () => {
    foldMemory.set('gone', 'a', true); foldMemory.set('kept', 'a', true); foldMemory.set('gone2', 'a', true);
    foldMemory.flush();
    foldMemory.forget('gone');
    expect(localStorage.getItem(key('gone'))).toBeNull();
    resetFoldMemoryForTests();
    foldMemory.prune(new Set(['kept']));
    expect(localStorage.getItem(key('gone2'))).toBeNull();
    expect(localStorage.getItem(key('kept'))).not.toBeNull();
  });
  it('sweep drops entries nobody touched for the restore age, and keeps the rest', () => {
    localStorage.setItem(key('old'), JSON.stringify({ v: { open: { a: true } }, at: Date.now() - LIFECYCLE.restoreMaxAgeMs - 1 }));
    localStorage.setItem(key('fresh'), JSON.stringify({ v: { open: { a: true } }, at: Date.now() }));
    foldMemory.sweep();
    expect(localStorage.getItem(key('old'))).toBeNull();
    expect(localStorage.getItem(key('fresh'))).not.toBeNull();
  });
  it('blocked storage: the folds still hold for this run', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    foldMemory.set('c', 'a', true);
    expect(() => foldMemory.flush()).not.toThrow();
    expect(foldMemory.get('c', 'a')).toBe(true);
    spy.mockRestore();
  });
});
