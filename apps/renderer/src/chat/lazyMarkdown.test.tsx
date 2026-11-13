import { describe, expect, it, vi } from 'vitest';

const gate = vi.hoisted(() => ({ fail: true }));
vi.mock('./Markdown', () => ({
  get Markdown() {
    if (gate.fail) throw new Error('chunk failed');
    return function Markdown() { return null; };
  },
}));
const { preloadMarkdown } = await import('./LazyMarkdown');

describe('lazy markdown', () => {
  it('a failed chunk load can be tried again', async () => {
    gate.fail = true;
    await expect(preloadMarkdown()).rejects.toThrow(/chunk failed/);
    gate.fail = false;
    await expect(preloadMarkdown()).resolves.toEqual({ default: expect.any(Function) });
  });
});
