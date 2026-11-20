import { describe, expect, it } from 'vitest';
import { filesLine } from './parts/ResultCard';

describe('the result card line', () => {
  it('adds up the file rows, so it agrees with the Changes list even when the host total is off', () => {
    const files = { count: 2, add: 12, del: 3, diff: true, list: [{ path: 'a', add: 6, del: 2 }, { path: 'b', add: 4, del: 1 }] };
    expect(filesLine({ files } as never)).toBe('2 files · +10 −3');
  });
});
