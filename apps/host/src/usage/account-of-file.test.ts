import { describe, expect, it } from 'vitest';
import { accountOfFileLookup } from './account-of-file.js';

describe('accountOfFileLookup (IDX-1681)', () => {
  it('lists the folders once for many files, picks the longest folder, and refreshes after the ttl', () => {
    let calls = 0;
    let t = 1000;
    const find = accountOfFileLookup(() => { calls++; return [{ folder: '/a', id: 'one', plan: 'P' }, { folder: '/a/b', id: 'two', plan: 'P' }]; }, () => t, 10_000);
    for (let i = 0; i < 500; i++) find(`/a/x${i}.jsonl`);
    expect(calls).toBe(1);
    expect(find('/a/b/f.jsonl')?.id).toBe('two');
    expect(find('/a/f.jsonl')?.id).toBe('one');
    expect(find('/abc/f.jsonl')).toBeUndefined();
    t += 10_001;
    find('/a/f.jsonl');
    expect(calls).toBe(2);
  });
});
