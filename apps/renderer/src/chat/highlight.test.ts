import { expect, it } from 'vitest';
import { loadHighlighter } from './highlight';

it('highlights one language with the javascript engine and leaves an unknown language to the caller', async () => {
  const paint = await loadHighlighter();
  const html = await paint('const n = 1\n', 'js');
  expect(html).toContain('shiki');
  expect(html).toContain('const');
  await expect(paint('plain', 'not-a-language-xyz')).rejects.toThrow(/not-a-language-xyz/);
}, 20000);
