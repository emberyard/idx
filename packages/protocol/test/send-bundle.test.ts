import { describe, expect, it } from 'vitest';
import { bundleItems, buildBundle } from '../src/send-bundle.js';

describe('IDX-1626: messages sent together stay separate', () => {
  it('a lone message is unchanged', () => {
    expect(bundleItems({ text: 'hi', imagePaths: ['/p/a.png'] })).toEqual([{ text: 'hi', imagePaths: ['/p/a.png'], promptText: 'hi' }]);
  });
  it('two messages: each bounded and numbered, its pictures named inside its own section, no bare separator', () => {
    const items = bundleItems({ text: 'A', bundle: [{ text: 'A', imagePaths: ['/1', '/2', '/3'] }, { text: 'B', imagePaths: ['/4', '/5'] }] });
    expect(items.map((i) => i.text)).toEqual(['A', 'B']);
    expect(items.map((i) => i.imagePaths)).toEqual([['/1', '/2', '/3'], ['/4', '/5']]);
    expect(items[0]!.promptText).toContain('Message 1 of 2');
    expect(items[0]!.promptText).toContain('Pictures 1-3 follow');
    expect(items[1]!.promptText).toContain('Message 2 of 2');
    expect(items[1]!.promptText).toContain('Pictures 4-5 follow');
    expect(items[1]!.promptText).not.toContain('Pictures 1');
    expect(items.some((i) => /^---$/m.test(i.promptText))).toBe(false);
  });
  it('buildBundle puts each message\'s pictures right after its own text', async () => {
    const out = await buildBundle<string>(
      { text: 'A', bundle: [{ text: 'A', imagePaths: ['/1'] }, { text: 'B', imagePaths: ['/2'] }] },
      async (t, imgs) => ({ blocks: [`T:${t}`, ...imgs.map((i) => `I:${i}`)], unread: [] }),
    );
    expect(out.blocks).toHaveLength(4);
    expect(out.blocks[0]).toMatch(/^T:.*Message 1 of 2.*\nA\n\[Picture 1 follows/s);
    expect(out.blocks[1]).toBe('I:/1');
    expect(out.blocks[2]).toMatch(/^T:Message 2 of 2.*\nB\n\[Picture 2 follows/s);
    expect(out.blocks[3]).toBe('I:/2');
  });
});
