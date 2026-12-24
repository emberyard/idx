import { describe, expect, it } from 'vitest';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { parseInline, parseMarkdown, splitFences } from '../src/markdown';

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

describe('IDX-1884 a named chat on the phone', () => {
  const id = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';
  const kinds = (src: string) => parseInline(src).map((r) => r.t);

  it('a link with its id written again is one chat run', () => {
    const runs = parseInline(`see [Launch copy](idx://chat/${id}) ${id} now`);
    expect(runs.map((r) => r.t)).toEqual(['text', 'chat', 'text']);
    expect(runs[1]).toMatchObject({ id, label: 'Launch copy', bare: false });
  });

  it('a bare id and a bare address are chat runs; code is left alone', () => {
    expect(kinds(`ask ${id}`)).toEqual(['text', 'chat']);
    expect(kinds(`idx://chat/${id}`)).toEqual(['chat']);
    expect(kinds(`\`${id}\``)).toEqual(['code']);
  });

  it('a chip inside bold or italic is still a chip, not a raw link', () => {
    expect(kinds(`**see [a](idx://chat/${id})**`)).toEqual(['text', 'chat']);
    expect(kinds(`*see [a](idx://chat/${id})*`)).toEqual(['text', 'chat']);
    expect(kinds('**bold** stays')).toEqual(['strong', 'text']);
  });
});
