import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseCsv, sortRows } from './csv';
import { extOf, fileKindOf, hasSourceTab, isTextKind } from './fileKinds';
import { childPath, matchPaths } from './jsonTree';
import { parseNotebook } from './notebook';

describe('ticket 263-266: file kinds', () => {
  it('picks a preview from the extension; unknown text is code; dotfiles and no extension too', () => {
    expect(['a.md', 'a.html', 'a.PNG', 'a.svg', 'a.pdf', 'a.csv', 'a.tsv', 'a.json', 'a.ipynb', 'a.log', 'a.ts', 'Makefile', '.env', 'a.tar.gz'].map(fileKindOf))
      .toEqual(['markdown', 'html', 'image', 'svg', 'pdf', 'csv', 'csv', 'json', 'notebook', 'text', 'code', 'code', 'code', 'code']);
    expect(extOf('/a/b/c.JSON')).toBe('json');
    expect(isTextKind('svg')).toBe(false);
    expect(isTextKind('csv')).toBe(true);
    expect(hasSourceTab('json')).toBe(true);
    expect(hasSourceTab('text')).toBe(false);
  });
});

describe('ticket 265: CSV', () => {
  it('reads quotes, doubled quotes, embedded newlines, CRLF and a BOM', () => {
    expect(parseCsv('﻿name,note\r\n"Smith, J","said ""hi"""\r\n"two\nlines",x\r\n')).toEqual([['name', 'note'], ['Smith, J', 'said "hi"'], ['two\nlines', 'x']]);
  });
  it('detects the delimiter from the header', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    expect(detectDelimiter('"a,b",c')).toBe(',');
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('sorts numbers as numbers, text naturally, stably, both ways', () => {
    const rows = [['b', '10'], ['a', '9'], ['c', '1,000'], ['d', '9']];
    expect(sortRows(rows, 1, 'asc').map((r) => r[0])).toEqual(['a', 'd', 'b', 'c']);
    expect(sortRows(rows, 1, 'desc').map((r) => r[0])).toEqual(['c', 'b', 'a', 'd']);
    expect(sortRows([['file10'], ['file2'], ['File1']], 0, 'asc').map((r) => r[0])).toEqual(['File1', 'file2', 'file10']);
  });
});

describe('ticket 265: JSON tree', () => {
  it('writes paths a person can paste', () => {
    expect(childPath(childPath(childPath('$', 'items'), 2), 'name')).toBe('$.items[2].name');
    expect(childPath('$', 'a-b')).toBe('$["a-b"]');
  });
  it('a search keeps matching nodes and their ancestors, by key or by value, any case', () => {
    const doc = { user: { name: 'Ada', tags: ['x', 'Math'] }, other: 1 };
    expect([...matchPaths(doc, 'math')].sort()).toEqual(['$', '$.user', '$.user.tags', '$.user.tags[1]']);
    expect([...matchPaths(doc, 'NAME')].sort()).toEqual(['$', '$.user', '$.user.name']);
    expect(matchPaths(doc, '  ').size).toBe(0);
    expect(matchPaths(doc, 'zzz').size).toBe(0);
  });
});

describe('ticket 266: notebook', () => {
  const nb = JSON.stringify({ metadata: { language_info: { name: 'python' } }, nbformat: 4, cells: [
    { cell_type: 'markdown', source: ['# Title\n', 'text'] },
    { cell_type: 'code', execution_count: 3, source: 'print(1)', outputs: [
      { output_type: 'stream', name: 'stdout', text: ['1\n'] },
      { output_type: 'execute_result', data: { 'text/plain': ['2'], 'text/html': '<b>2</b>' } },
      { output_type: 'display_data', data: { 'image/png': 'aGk=\n', 'text/plain': '<Figure>' } },
      { output_type: 'display_data', data: { 'application/vnd.widget': {} } },
      { output_type: 'error', ename: 'ValueError', evalue: 'bad', traceback: ['\u001b[31mValueError\u001b[0m: bad'] },
    ] },
  ] });
  it('reads cells in order with text, image, error and skipped outputs; strips colour codes; never runs anything', () => {
    const r = parseNotebook(nb)!;
    expect(r.language).toBe('python');
    expect(r.cells.map((c) => c.type)).toEqual(['markdown', 'code']);
    expect(r.cells[0]!.source).toBe('# Title\ntext');
    expect(r.cells[1]).toMatchObject({ count: 3, source: 'print(1)' });
    expect(r.cells[1]!.outputs).toEqual([
      { kind: 'text', text: '1\n', stream: 'stdout' },
      { kind: 'text', text: '2' },
      { kind: 'image', mime: 'image/png', data: 'aGk=' },
      { kind: 'skipped', mime: 'application/vnd.widget' },
      { kind: 'error', text: 'ValueError: bad' },
    ]);
  });
  it('a file that is not a notebook is null', () => {
    expect(parseNotebook('{"a":1}')).toBeNull();
    expect(parseNotebook('nope')).toBeNull();
  });
});
