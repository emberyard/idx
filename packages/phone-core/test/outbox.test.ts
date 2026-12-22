import { describe, expect, it } from 'vitest';
import { createOutbox, createSendIds, type OutboxStorage } from '../src/outbox.ts';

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

describe('the id of a message that may go again (IDX-1874)', () => {
  it('is the same for every try, also after a restart, until it is done', () => {
    const storage = memory();
    const id = createSendIds(storage, 'ids').idFor('a', 'continue');
    const later = createSendIds(storage, 'ids');
    expect(later.idFor('a', ' continue ')).toBe(id);
    expect(later.idFor('b', 'continue')).not.toBe(id);
    later.done('a', 'continue');
    expect(later.idFor('a', 'continue')).not.toBe(id);
  });

  it('is never kept for a picture without words, so the next picture is a message of its own', () => {
    const ids = createSendIds(memory(), 'ids');
    expect(ids.idFor('a', '')).not.toBe(ids.idFor('a', ''));
  });
});
