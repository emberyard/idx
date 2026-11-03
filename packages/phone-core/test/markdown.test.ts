import { describe, expect, it } from 'vitest';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { parseMarkdown, splitFences } from '../src/markdown';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `const line${i} = ${i};`).join('\n');

describe('phone markdown', () => {
  it('keeps a 200-line block, a table with code spans, and a nested list', () => {
    const body = lines(200);
    const src = [
      '## Results',
      '',
      'See **bold** and *italic* and `inline`.',
      '',
      '- outer',
      '  - inner',
      '  - [x] done',
      '  - [ ] later',
      '',
      '| Name | Note |',
      '| --- | --- |',
      '| `pnpm` | apps/mobile/src/screens/ChatParts.tsx |',
      '',
      '> a quote',
      '',
      'Open https://example.com/pr/1 please.',
      '',
      '```ts',
      body,
      '```',
    ].join('\n');
    const blocks = parseMarkdown(src);
    expect(blocks.map((b) => b.t)).toEqual(['h', 'p', 'list', 'table', 'quote', 'p', 'code']);
    const list = blocks[2];
    expect(list?.t === 'list' && list.items[0]?.children.map((c) => c.task)).toEqual([null, true, false]);
    const table = blocks[3];
    expect(table?.t === 'table' && table.rows[0]?.[0]?.[0]).toMatchObject({ t: 'code', s: 'pnpm' });
    expect(table?.t === 'table' && table.rows[0]?.[1]?.[0]).toMatchObject({ t: 'path' });
    const prose = blocks[5];
    expect(prose?.t === 'p' && prose.in.some((p) => p.t === 'url')).toBe(true);
    const code = blocks[6];
    expect(code?.t === 'code' && code.lang === 'ts' && code.open === false && code.text.split('\n')).toHaveLength(200);
  });

  it('treats an unclosed fence as code', () => {
    expect(splitFences('Say\n```sh\npnpm test')).toEqual([
      { code: false, text: 'Say', lang: '', open: false },
      { code: true, text: 'pnpm test', lang: 'sh', open: true },
    ]);
    expect(splitFences('half ``` open')).toEqual([{ code: false, text: 'half ``` open', lang: '', open: false }]);
  });

  it('names a hidden tool tail in words', () => {
    expect(PHONE_CHAT_V2.copy.earlierLines(37)).toBe('37 earlier lines');
    expect(PHONE_CHAT_V2.copy.earlierLines(1)).toBe('1 earlier line');
  });
});
