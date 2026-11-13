import { describe, expect, it } from 'vitest';
import { PlanBook } from '../src/git/plan-book.js';

describe('PlanBook', () => {
  it('a plan replaced while its fingerprint is read is not the one that runs, and consuming it leaves the newer plan', async () => {
    const book = new PlanBook(() => 1_000);
    let release: (fp: string) => void = () => undefined;
    const current = (): Promise<string> => new Promise((resolve) => { release = resolve; });
    const tokenA = book.issue('s', 'commit', 'fp-a', { n: 1 });
    const checking = book.check('s', 'commit', tokenA, current);
    const tokenB = book.issue('s', 'commit', 'fp-b', { n: 2 });
    release('fp-a');
    await expect(checking).rejects.toThrow();
    book.consume('s', 'commit', tokenA);
    const live = await book.check('s', 'commit', tokenB, async () => 'fp-b');
    expect(live.token).toBe(tokenB);
    expect(live.data).toEqual({ n: 2 });
    book.drop('s');
    await expect(book.check('s', 'commit', tokenB, async () => 'fp-b')).rejects.toThrow();
  });
});
