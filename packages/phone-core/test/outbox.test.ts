import { describe, expect, it } from 'vitest';
import { createOutbox, type OutboxStorage } from '../src/outbox.ts';

function memory(): OutboxStorage {
  const box = new Map<string, string>();
  return {
    getItem: (key) => box.get(key) ?? null,
    setItem: (key, value) => { box.set(key, value); },
    removeItem: (key) => { box.delete(key); },
  };
}

describe('persistent outbox (IDX-1185 PH-59)', () => {
  it('replays queued messages after a new store reads the same storage', () => {
    const storage = memory();
    const first = createOutbox(storage);
    expect(first.enqueue('chat-1', '  Ship the inbox  ')).toBe(true);
    expect(first.enqueue('chat-1', '   ')).toBe(false);
    const second = createOutbox(storage);
    expect(second.replay('chat-1')).toEqual(['Ship the inbox']);
    expect(second.shift('chat-1')).toBe('Ship the inbox');
    expect(createOutbox(storage).replay('chat-1')).toEqual([]);
  });

  it('keeps each chat separate', () => {
    const storage = memory();
    const box = createOutbox(storage);
    box.enqueue('a', 'one');
    box.enqueue('b', 'two');
    expect(createOutbox(storage).all()).toEqual({ a: ['one'], b: ['two'] });
  });
});
